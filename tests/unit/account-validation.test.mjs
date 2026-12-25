// Unit tests for the account form helpers: validation
// (src/modules/accounts/validation.ts) and error messages
// (src/modules/accounts/error-messages.ts).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";

const validation = await import("../../src/modules/accounts/validation.ts");
const { describeAccountError, formatRetryDelay } = await import("../../src/modules/accounts/error-messages.ts");
const { ApiError } = await import("../../src/services/api/client.ts");

describe("validateNewPassword (policy: 10 to 128 characters)", () => {
  const { validateNewPassword } = validation;

  it("accepts the bounds", () => {
    assert.equal(validateNewPassword("a".repeat(10)), null);
    assert.equal(validateNewPassword("a".repeat(128)), null);
  });

  it("rejects empty, too short and too long passwords", () => {
    assert.match(validateNewPassword(""), /Saisis un mot de passe\./);
    assert.match(validateNewPassword("a".repeat(9)), /au moins 10 caractères \(9 pour l'instant\)/);
    assert.match(validateNewPassword("a".repeat(129)), /au maximum 128/);
  });

  it("counts characters, not UTF-16 code units", () => {
    // 10 astral characters are 20 code units but 10 characters.
    assert.equal(validateNewPassword("\u{1F512}".repeat(10)), null);
    assert.notEqual(validateNewPassword("\u{1F512}".repeat(9)), null);
  });
});

describe("other validators", () => {
  it("validates email addresses", () => {
    assert.equal(validation.validateEmail(" ada@example.com "), null);
    assert.match(validation.validateEmail(""), /Saisis ton adresse e-mail\./);
    for (const value of ["ada", "ada@", "ada@example", "a b@example.com"]) {
      assert.match(validation.validateEmail(value), /Saisis une adresse e-mail valide, comme nom@exemple\.com\./, value);
    }
  });

  it("checks the confirmation", () => {
    assert.equal(validation.validatePasswordConfirmation("abcdefghij", "abcdefghij"), null);
    assert.match(validation.validatePasswordConfirmation("abcdefghij", ""), /Confirm/);
    assert.match(validation.validatePasswordConfirmation("abcdefghij", "abcdefghik"), /Les mots de passe ne correspondent pas\./);
  });

  it("normalizes display names", () => {
    assert.equal(validation.normalizeDisplayName("  Ada  "), "Ada");
    assert.equal(validation.normalizeDisplayName("   "), null);
  });

  it("collects errors in order and detects them", () => {
    const errors = validation.collectErrors([
      ["email", null],
      ["password", "Saisis un mot de passe."],
    ]);
    assert.deepEqual(errors, { password: "Saisis un mot de passe." });
    assert.equal(validation.hasErrors(errors), true);
    assert.equal(validation.hasErrors({ email: undefined }), false);
  });

  it("only allows same-origin relative redirects", () => {
    assert.equal(validation.safeRedirectPath("/projects?x=1"), "/projects?x=1");
    for (const value of [null, "", "https://evil.example", "//evil.example", "/\\evil.example", "javascript:x"]) {
      assert.equal(validation.safeRedirectPath(value), "/account/settings", String(value));
    }
  });
});

describe("describeAccountError", () => {
  const http = (status, code, extra = {}) => new ApiError("http", `server says ${code}`, { status, code, ...extra });

  it("maps email_taken to the email field", () => {
    const result = describeAccountError(http(409, "email_taken"), "sign_up");
    assert.match(result.fieldErrors.email, /Cette adresse e-mail est déjà utilisée\. Connecte-toi ou réin/);
    assert.equal(result.code, "email_taken");
  });

  it("maps invalid_credentials by context", () => {
    assert.match(describeAccountError(http(401, "invalid_credentials"), "sign_in").message, /L'adresse e-mail ou le mot de passe est incorrect\./);
    const change = describeAccountError(http(401, "invalid_credentials"), "change_password");
    assert.match(change.fieldErrors.current_password, /incorrect/);
    const deletion = describeAccountError(http(401, "invalid_credentials"), "delete_account");
    assert.match(deletion.fieldErrors.password, /incorrect/);
  });

  it("states the retry delay of too_many_attempts", () => {
    const result = describeAccountError(http(429, "too_many_attempts", { retryAfter: 120 }), "sign_in");
    assert.match(result.message, /Trop de tentatives.*réessaie dans 2 minutes/);
    const generic = describeAccountError(http(429, "too_many_requests"), "sign_up");
    assert.match(generic.message, /Trop de demandes\. Réessaie dans quelques minutes/);
  });

  it("explains version_conflict, invalid_token and network errors", () => {
    assert.match(describeAccountError(http(409, "version_conflict"), "profile").message, /Ton profil a été modifié ailleurs \(un autre onglet ou appare/);
    assert.match(describeAccountError(http(400, "invalid_token"), "reset_confirm").message, /Ce lien est invalide ou a expiré\. Demande un nouveau lien ci/);
    assert.match(describeAccountError(http(400, "invalid_token"), "verify_email").message, /lien de vérification/);
    const network = describeAccountError(new ApiError("network", "x"), "sign_in");
    assert.match(network.message, /Impossible de joindre le serveur\. Vérifie ta connexion et ré/);
    assert.equal(network.code, "network_error");
    assert.match(describeAccountError(new ApiError("timeout", "x"), "sign_in").message, /trop de temps/);
  });

  it("maps 422 details to fields and hides 5xx messages", () => {
    const invalid = http(422, "validation_error", {
      details: [{ location: ["body", "display_name"], message: "Too long." }],
    });
    const result = describeAccountError(invalid, "profile");
    assert.deepEqual(result.fieldErrors, { display_name: "Too long." });
    assert.match(result.message, /champs signalés/);
    const server = describeAccountError(http(500, "internal_error"), "profile");
    assert.ok(!server.message.includes("server says"));
  });

  it("formats retry delays", () => {
    assert.equal(formatRetryDelay(0), "1 seconde");
    assert.equal(formatRetryDelay(45), "45 secondes");
    assert.equal(formatRetryDelay(60), "1 minute");
    assert.equal(formatRetryDelay(61), "2 minutes");
    assert.equal(formatRetryDelay(3600), "1 heure");
    assert.equal(formatRetryDelay(3900), "1 heure 5 minutes");
  });
});
