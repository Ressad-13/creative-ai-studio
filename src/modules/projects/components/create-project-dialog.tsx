"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormField } from "@/components/ui/form-field";
import { Input, inputClasses } from "@/components/ui/input";
import { describeProjectError } from "@/services/projects/errors";
import type { ProjectsService } from "@/services/projects/projects-api";
import { PROJECT_KINDS, PROJECT_NAME_MAX_LENGTH, type Project, type ProjectKind } from "@/types/projects";
import { kindLabels, validateProjectName } from "../format";

interface CreateProjectDialogProps {
  open: boolean;
  onClose: () => void;
  service: ProjectsService;
  onCreated: (project: Project) => void;
}

/** "Nouveau projet" dialog: name and kind, sent to POST /api/v1/projects. */
export function CreateProjectDialog({ open, onClose, service, onCreated }: CreateProjectDialogProps) {
  return (
    <Dialog open={open} onClose={onClose} title="Nouveau projet" description="Donne un nom à ton projet et choisis son type.">
      {open && <CreateProjectForm service={service} onCreated={onCreated} onCancel={onClose} />}
    </Dialog>
  );
}

function CreateProjectForm({
  service,
  onCreated,
  onCancel,
}: {
  service: ProjectsService;
  onCreated: (project: Project) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState<ProjectKind>("photo");
  const [nameError, setNameError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const alertRef = useRef<HTMLDivElement>(null);

  // Focus the error once it is rendered (requestAnimationFrame can run before the commit).
  useEffect(() => {
    if (formError) alertRef.current?.focus();
  }, [formError]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const error = validateProjectName(name);
    setNameError(error);
    setFormError(null);
    if (error) {
      nameRef.current?.focus();
      return;
    }
    setPending(true);
    try {
      const project = await service.createProject({ name, kind });
      onCreated(project);
    } catch (cause) {
      const described = describeProjectError(cause, "create");
      if (described.fieldErrors.name) {
        setNameError(described.fieldErrors.name);
        nameRef.current?.focus();
      } else {
        setFormError(described.message);
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <form noValidate aria-label="Nouveau projet" onSubmit={handleSubmit} className="flex flex-col gap-4">
      {formError && (
        <Alert ref={alertRef} tone="danger" title="Le projet n'a pas été créé">
          {formError}
        </Alert>
      )}
      <FormField id="new-project-name" label="Nom" required error={nameError} hint={`Jusqu'à ${PROJECT_NAME_MAX_LENGTH} caractères.`}>
        {(control) => (
          <Input
            {...control}
            ref={nameRef}
            data-autofocus
            name="name"
            autoComplete="off"
            maxLength={PROJECT_NAME_MAX_LENGTH * 2}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setNameError(null);
            }}
          />
        )}
      </FormField>
      <FormField id="new-project-kind" label="Type" required>
        {(control) => (
          <select
            {...control}
            name="kind"
            className={inputClasses}
            value={kind}
            onChange={(event) => setKind(event.target.value as ProjectKind)}
          >
            {PROJECT_KINDS.map((value) => (
              <option key={value} value={value}>
                {kindLabels[value]}
              </option>
            ))}
          </select>
        )}
      </FormField>
      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button variant="secondary" onClick={onCancel}>
          Annuler
        </Button>
        <Button type="submit" aria-disabled={pending || undefined}>
          {pending ? "Création…" : "Créer le projet"}
        </Button>
      </div>
    </form>
  );
}
