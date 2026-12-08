// Unit tests for the media library query: URL parsing and writing, the list
// request it makes, and which new files belong in the current list.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";

const {
  DEFAULT_SORT,
  EMPTY_LIBRARY_QUERY,
  MAX_SEARCH_LENGTH,
  hasActiveFilters,
  kindFilters,
  libraryQueryString,
  matchesLibraryQuery,
  parseLibraryQuery,
  sortOptions,
} = await import("../../src/modules/media/library-query.ts");
const { listQueryString } = await import("../../src/services/media/media-api.ts");
const { contentTypeFor, isAllowedType } = await import("../../src/services/media/content-types.ts");

const PROJECT = "11111111-2222-4333-8444-555555555555";

describe("media library query", () => {
  it("reads every parameter from the URL", () => {
    assert.deepEqual(
      parseLibraryQuery(`?q=beach&kind=video&status=ready&sort=name_asc&project_id=${PROJECT.toUpperCase()}`),
      { projectId: PROJECT, status: "ready", q: "beach", kind: "video", sort: "name_asc" },
    );
    assert.deepEqual(parseLibraryQuery(""), EMPTY_LIBRARY_QUERY);
  });

  it("ignores unknown or malformed values", () => {
    const query = parseLibraryQuery("?kind=document&status=gone&sort=random&project_id=nope");
    assert.deepEqual(query, EMPTY_LIBRARY_QUERY);
    assert.equal(parseLibraryQuery(`?q=${"x".repeat(150)}`).q.length, MAX_SEARCH_LENGTH);
  });

  it("writes only what differs from the defaults and keeps other parameters", () => {
    assert.equal(libraryQueryString(EMPTY_LIBRARY_QUERY), "");
    assert.equal(
      libraryQueryString({ ...EMPTY_LIBRARY_QUERY, q: "  sea gull ", kind: "image", sort: "size_desc" }, "?utm=1&q=old"),
      "?utm=1&q=sea+gull&kind=image&sort=size_desc",
    );
    assert.equal(libraryQueryString({ ...EMPTY_LIBRARY_QUERY, sort: DEFAULT_SORT, status: "failed" }), "?status=failed");
    const round = { projectId: PROJECT, status: "processing", q: "100% _x", kind: "audio", sort: "created_asc" };
    assert.deepEqual(parseLibraryQuery(libraryQueryString(round)), round);
  });

  it("knows when filters narrow the list", () => {
    assert.equal(hasActiveFilters(EMPTY_LIBRARY_QUERY), false);
    assert.equal(hasActiveFilters({ ...EMPTY_LIBRARY_QUERY, sort: "name_asc", projectId: PROJECT }), false);
    assert.equal(hasActiveFilters({ ...EMPTY_LIBRARY_QUERY, q: "  " }), false);
    for (const changes of [{ q: "a" }, { kind: "video" }, { status: "ready" }]) {
      assert.equal(hasActiveFilters({ ...EMPTY_LIBRARY_QUERY, ...changes }), true);
    }
  });

  it("offers the type filters and the six sort orders of the server", () => {
    assert.deepEqual(kindFilters.map((option) => option.value), [null, "image", "video", "audio"]);
    assert.deepEqual(
      sortOptions.map((option) => option.value),
      ["created_desc", "created_asc", "name_asc", "name_desc", "size_desc", "size_asc"],
    );
  });

  it("asks the server with q, kind and sort (default sort omitted)", () => {
    assert.equal(
      listQueryString({ q: " beach ", kind: "image", sort: "name_desc", status: "ready", limit: 24, cursor: "abc" }),
      "?status=ready&q=beach&kind=image&sort=name_desc&limit=24&cursor=abc",
    );
    assert.equal(listQueryString({ q: "  ", sort: "created_desc", limit: 24 }), "?limit=24");
  });

  it("keeps a new file only when it matches the current query", () => {
    const media = { filename: "Beach_100%.JPG", content_type: "image/jpeg", status: "ready", project_id: null };
    const query = (changes) => ({ ...EMPTY_LIBRARY_QUERY, ...changes });
    assert.equal(matchesLibraryQuery(media, query({})), true);
    assert.equal(matchesLibraryQuery(media, query({ q: "beach_100%" })), true);
    assert.equal(matchesLibraryQuery(media, query({ q: "beach 100" })), false);
    assert.equal(matchesLibraryQuery(media, query({ kind: "image", status: "ready" })), true);
    assert.equal(matchesLibraryQuery(media, query({ kind: "video" })), false);
    assert.equal(matchesLibraryQuery(media, query({ status: "processing" })), false);
    assert.equal(matchesLibraryQuery(media, query({ projectId: PROJECT })), false);
  });

  it("declares camera RAW files from their extension when the browser does not know them", () => {
    const cases = {
      "IMG_0001.DNG": "image/x-adobe-dng",
      "IMG_0002.cr2": "image/x-canon-cr2",
      "IMG_0003.CR3": "image/x-canon-cr3",
      "DSC_0004.NEF": "image/x-nikon-nef",
      "DSC00005.ARW": "image/x-sony-arw",
      "DSCF0006.RAF": "image/x-fuji-raf",
    };
    for (const [name, type] of Object.entries(cases)) {
      assert.equal(contentTypeFor({ name, type: "" }), type, name);
      assert.equal(contentTypeFor({ name, type: "application/octet-stream" }), type, name);
      assert.equal(isAllowedType(type), true, type);
    }
    assert.equal(contentTypeFor({ name: "IMG_0001.DNG", type: "image/x-adobe-dng" }), "image/x-adobe-dng");
  });
});
