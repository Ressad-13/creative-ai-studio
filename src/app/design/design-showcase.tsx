"use client";

import { useState, type ReactNode } from "react";
import { useToast } from "@/components/feedback/toast";
import { PageContainer, PageHeader } from "@/components/layout/page-header";
import { ThemeSegmented } from "@/components/layout/theme-menu";
import { useTheme } from "@/components/layout/theme-provider";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, IconButton } from "@/components/ui/button";
import { Card, CardBody, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { FormField } from "@/components/ui/form-field";
import { Icon, iconNames } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/menu";
import { InspectorSection, Panel } from "@/components/ui/panel";
import { Pill } from "@/components/ui/pill";
import { Progress } from "@/components/ui/progress";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Select, Textarea } from "@/components/ui/select";
import { Sheet } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Slider } from "@/components/ui/slider";
import { Spinner } from "@/components/ui/spinner";
import { StatusBadge } from "@/components/ui/status-badge";
import { Switch } from "@/components/ui/switch";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { Tooltip } from "@/components/ui/tooltip";
import { buttonClasses } from "@/components/ui/button";
import { useHydrated } from "@/hooks/use-hydrated";
import { contrastRatio } from "@/lib/contrast";

const colorTokens = [
  ["canvas", "Canevas"],
  ["surface-sunken", "Surface creusée"],
  ["surface", "Surface"],
  ["surface-raised", "Surface en relief"],
  ["surface-hover", "Surface au survol"],
  ["line", "Trait"],
  ["line-strong", "Trait fort"],
  ["fg", "Texte"],
  ["fg-muted", "Texte atténué"],
  ["fg-subtle", "Texte discret"],
  ["accent", "Accent"],
  ["accent-fg", "Texte d'accent"],
  ["highlight", "Surlignage"],
  ["success", "Succès"],
  ["warning", "Attention"],
  ["danger", "Danger"],
  ["info", "Info"],
  ["focus-ring", "Anneau de focus"],
] as const;

const textOnSurface = ["fg", "fg-muted", "fg-subtle", "accent-fg", "success", "warning", "danger", "info"] as const;

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4">
      <h2 id={id} className="text-heading font-semibold text-fg">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Example({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{label}</CardTitle>
      </CardHeader>
      <CardBody className="flex flex-wrap items-center gap-3">{children}</CardBody>
    </Card>
  );
}

/**
 * Current value of the color tokens. Read during render once hydrated: the
 * theme store re-renders this component whenever <html data-theme> changes.
 */
function useTokenValues(resolved: string): Record<string, string> {
  const hydrated = useHydrated();
  if (!hydrated) return {};
  void resolved;
  const style = getComputedStyle(document.documentElement);
  return Object.fromEntries(colorTokens.map(([token]) => [token, style.getPropertyValue(`--${token}`).trim()]));
}

const radiusClasses = { sm: "rounded-sm", md: "rounded-md", lg: "rounded-lg", xl: "rounded-xl" } as const;

export function DesignShowcase() {
  const { resolved } = useTheme();
  const tokens = useTokenValues(resolved);
  const toast = useToast();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [exposure, setExposure] = useState(12);
  const [snap, setSnap] = useState(true);
  const [tool, setTool] = useState<"select" | "crop" | "adjust">("crop");
  const [tab, setTab] = useState("adjust");

  return (
    <PageContainer>
      <PageHeader
        eyebrow="Aide aux développeurs"
        title="Système de design"
        description="Jetons et composants partagés de l'interface, dans le thème actuel. Les valeurs des démos ci-dessous sont des exemples, pas de vraies données."
        actions={<ThemeSegmented />}
      />

      <Section id="ds-colors" title="Jetons de couleur">
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Jetons de couleur">
          {colorTokens.map(([token, label]) => (
            <li key={token} className="flex items-center gap-3 rounded-lg border border-line bg-surface p-3">
              <span
                aria-hidden
                className="size-10 shrink-0 rounded-md border border-line"
                style={{ background: `var(--${token})` }}
              />
              <span className="flex min-w-0 flex-col">
                <span className="text-sm font-medium text-fg">{label}</span>
                <span className="font-mono text-xs text-fg-subtle">
                  --{token} {tokens[token] ?? ""}
                </span>
              </span>
            </li>
          ))}
        </ul>
        <Card>
          <CardHeader>
            <CardTitle>Contraste du texte sur la surface (WCAG AA ≥ 4,5)</CardTitle>
          </CardHeader>
          <CardBody>
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4" aria-label="Rapports de contraste">
              {textOnSurface.map((token) => {
                const fg = tokens[token];
                const bg = tokens.surface;
                const ratio = fg && bg ? contrastRatio(fg, bg) : null;
                return (
                  <li key={token} className="flex items-center justify-between rounded-md bg-surface-raised px-3 py-2">
                    <span style={{ color: `var(--${token})` }} className="text-sm font-medium">
                      {token}
                    </span>
                    <span className="font-mono text-xs text-fg-muted">{ratio ? `${ratio.toFixed(2)}:1` : "…"}</span>
                  </li>
                );
              })}
            </ul>
          </CardBody>
        </Card>
      </Section>

      <Section id="ds-type" title="Typographie">
        <Card>
          <CardBody className="flex flex-col gap-4 pt-5">
            <p className="text-display font-semibold text-fg">Titre principal · Geist 40</p>
            <p className="text-title font-semibold text-fg">Titre · Geist 28</p>
            <p className="text-heading font-semibold text-fg">Intertitre · Geist 20</p>
            <p className="text-base text-fg">Corps · Geist 16. Portez ce vieux whisky au juge blond qui fume.</p>
            <p className="text-sm text-fg-muted">Petit · Geist 14. Textes secondaires et descriptions.</p>
            <p className="text-2xs font-semibold tracking-eyebrow text-fg-subtle uppercase">Surtitre · 11 majuscules</p>
            <p className="font-mono text-sm text-fg">Mono · Geist Mono 14 · 1920 × 1080 · +0.35 EV</p>
            <p className="text-xs text-fg-subtle">
              Geist et Geist Mono, licence SIL Open Font 1.1, hébergées sur le site (public/fonts/geist).
            </p>
          </CardBody>
        </Card>
      </Section>

      <Section id="ds-scales" title="Arrondis, élévation et mouvement">
        <div className="grid gap-4 sm:grid-cols-3">
          {(["sm", "md", "lg", "xl"] as const).map((radius) => (
            <div
              key={radius}
              className={`flex h-20 items-center justify-center border border-line bg-surface text-sm text-fg-muted ${radiusClasses[radius]}`}
            >
              rounded-{radius}
            </div>
          ))}
          {(["shadow-panel", "shadow-raised", "shadow-overlay"] as const).map((shadow) => (
            <div key={shadow} className={`flex h-20 items-center justify-center rounded-lg bg-surface text-sm text-fg-muted ${shadow}`}>
              {shadow}
            </div>
          ))}
        </div>
        <p className="text-sm text-fg-muted">
          Durées : <code className="font-mono text-fg">--duration-fast</code> 120 ms,{" "}
          <code className="font-mono text-fg">--duration-base</code> 180 ms,{" "}
          <code className="font-mono text-fg">--duration-slow</code> 280 ms. Courbes :{" "}
          <code className="font-mono text-fg">ease-standard</code>, <code className="font-mono text-fg">ease-emphasized</code>,{" "}
          <code className="font-mono text-fg">ease-exit</code>. Tout mouvement s&apos;arrête avec prefers-reduced-motion.
        </p>
      </Section>

      <Section id="ds-buttons" title="Boutons">
        <Example label="Variantes">
          <Button>Principal</Button>
          <Button variant="secondary">Secondaire</Button>
          <Button variant="outline">Contour</Button>
          <Button variant="subtle">Discret</Button>
          <Button variant="ghost">Fantôme</Button>
          <Button variant="danger">Danger</Button>
          <Button variant="dangerOutline">Contour danger</Button>
        </Example>
        <Example label="Tailles, icônes et états">
          <Button size="lg">Grand</Button>
          <Button>Moyen</Button>
          <Button size="sm">Petit</Button>
          <Button>
            <Icon name="plus" size={18} />
            Avec icône
          </Button>
          <IconButton label="Annuler" variant="secondary">
            <Icon name="undo" size={18} />
          </IconButton>
          <IconButton label="Plus d'actions" size="iconSm">
            <Icon name="more" size={18} />
          </IconButton>
          <Button loading>Enregistrement</Button>
          <Button disabled>Désactivé</Button>
        </Example>
      </Section>

      <Section id="ds-inputs" title="Champs et commandes">
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardBody className="flex flex-col gap-4 pt-5">
              <FormField id="ds-name" label="Nom du projet" hint="Champ d'exemple." required>
                {(control) => <Input {...control} placeholder="Exemple : série Lisbonne" />}
              </FormField>
              <FormField id="ds-error" label="E-mail" error="Saisis une adresse e-mail valide.">
                {(control) => <Input {...control} defaultValue="not-an-email" />}
              </FormField>
              <FormField id="ds-format" label="Format">
                {(control) => (
                  <Select {...control} defaultValue="png">
                    <option value="png">PNG</option>
                    <option value="jpeg">JPEG</option>
                    <option value="webp">WebP</option>
                  </Select>
                )}
              </FormField>
              <FormField id="ds-notes" label="Notes">
                {(control) => <Textarea {...control} placeholder="Notes d'exemple" />}
              </FormField>
            </CardBody>
          </Card>
          <Card>
            <CardBody className="flex flex-col gap-5 pt-5">
              <Slider
                label="Exposition (exemple)"
                min={-100}
                max={100}
                value={exposure}
                onValueChange={setExposure}
                format={(value) => (value > 0 ? `+${value}` : String(value))}
              />
              <Switch checked={snap} onCheckedChange={setSnap} label="Aimanter à la grille" description="Réglage d'exemple." />
              <SegmentedControl
                label="Outil"
                value={tool}
                onValueChange={setTool}
                options={[
                  { value: "select", label: "Sélection" },
                  { value: "crop", label: "Recadrer" },
                  { value: "adjust", label: "Réglages" },
                ]}
              />
              <SegmentedControl
                label="Alignement"
                size="sm"
                value={tool}
                onValueChange={setTool}
                options={[
                  { value: "select", label: "Vue grille", icon: "grid", iconOnly: true },
                  { value: "crop", label: "Vue calques", icon: "layers", iconOnly: true },
                  { value: "adjust", label: "Vue réglages", icon: "sliders", iconOnly: true },
                ]}
              />
            </CardBody>
          </Card>
        </div>
      </Section>

      <Section id="ds-overlays" title="Menus, infobulles, dialogues et panneaux">
        <Example label="Superpositions">
          <Menu
            align="start"
            trigger={(props) => (
              <button type="button" {...props} className={buttonClasses({ variant: "secondary" })}>
                Actions
                <Icon name="chevronDown" size={16} />
              </button>
            )}
          >
            <MenuLabel>Menu d&apos;exemple</MenuLabel>
            <MenuItem icon="copy" onSelect={() => toast.notify({ title: "Sélection dupliquée (exemple)" })}>
              Dupliquer
            </MenuItem>
            <MenuItem icon="pencil" onSelect={() => toast.notify({ title: "Sélection renommée (exemple)" })}>
              Renommer
            </MenuItem>
            <MenuItem icon="export" disabled>
              Exporter (indisponible)
            </MenuItem>
            <MenuSeparator />
            <MenuItem icon="trash" tone="danger" onSelect={() => toast.notify({ title: "Sélection supprimée (exemple)" })}>
              Supprimer
            </MenuItem>
          </Menu>
          <Tooltip content="Les infobulles ajoutent une aide ; jamais d'information essentielle.">
            <Button variant="ghost">
              <Icon name="info" size={18} />
              Survole-moi ou sélectionne-moi
            </Button>
          </Tooltip>
          <Button variant="secondary" onClick={() => setDialogOpen(true)}>
            Ouvrir un dialogue
          </Button>
          <Button variant="secondary" onClick={() => setSheetOpen(true)}>
            Ouvrir un panneau
          </Button>
        </Example>
        <Example label="Notifications (zones annoncées)">
          <Button variant="secondary" onClick={() => toast.notify({ title: "Enregistré (exemple)", tone: "success" })}>
            Notification de succès
          </Button>
          <Button variant="secondary" onClick={() => toast.notify({ title: "Information d'exemple", description: "Annonce discrète." })}>
            Notification d&apos;information
          </Button>
          <Button
            variant="secondary"
            onClick={() => toast.notify({ title: "Erreur d'exemple", description: "Annonce prioritaire ; reste jusqu'à sa fermeture.", tone: "danger" })}
          >
            Notification d&apos;erreur
          </Button>
        </Example>
        <Dialog
          open={dialogOpen}
          onClose={() => setDialogOpen(false)}
          title="Dialogue d'exemple"
          description="Dialogue modal natif : Échap le ferme et le focus revient au bouton."
        >
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDialogOpen(false)}>
              Annuler
            </Button>
            <Button data-autofocus onClick={() => setDialogOpen(false)}>
              Confirmer
            </Button>
          </div>
        </Dialog>
        <Sheet
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          title="Panneau d'exemple"
          description="Panneau du bas sur téléphone, panneau latéral sur les grands écrans."
          footer={<Button onClick={() => setSheetOpen(false)}>Terminé</Button>}
        >
          <Slider label="Valeur d'exemple" value={exposure} min={-100} max={100} onValueChange={setExposure} />
        </Sheet>
      </Section>

      <Section id="ds-panels" title="Onglets et panneaux d'inspecteur">
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardBody className="pt-3">
              <Tabs value={tab} onValueChange={setTab}>
                <TabList label="Onglets d'inspecteur d'exemple">
                  <Tab value="adjust">Réglages</Tab>
                  <Tab value="layers">Calques</Tab>
                  <Tab value="history">Historique</Tab>
                </TabList>
                <TabPanel value="adjust">Panneau des réglages (exemple).</TabPanel>
                <TabPanel value="layers">Panneau des calques (exemple).</TabPanel>
                <TabPanel value="history">Panneau de l&apos;historique (exemple).</TabPanel>
              </Tabs>
            </CardBody>
          </Card>
          <Panel
            title="Panneau"
            actions={
              <IconButton label="Réinitialiser (exemple)" size="iconSm">
                <Icon name="restore" size={16} />
              </IconButton>
            }
          >
            <InspectorSection title="Lumière" meta="Exemple">
              <Slider label="Exposition" value={exposure} min={-100} max={100} onValueChange={setExposure} />
            </InspectorSection>
            <InspectorSection title="Couleur" defaultOpen={false}>
              <p className="text-sm text-fg-muted">Replié par défaut (exemple).</p>
            </InspectorSection>
          </Panel>
        </div>
      </Section>

      <Section id="ds-feedback" title="États et retours">
        <Example label="Badges et pastilles">
          <Badge>Neutre</Badge>
          <Badge tone="accent">Accent</Badge>
          <Badge tone="success">Succès</Badge>
          <Badge tone="warning">Attention</Badge>
          <Badge tone="danger">Danger</Badge>
          <Badge tone="info">Info</Badge>
          <Pill tone="success">Connecté</Pill>
          <Pill tone="info" pulse>
            Vérification
          </Pill>
          <StatusBadge status="in_progress" />
          <StatusBadge status="not_started" />
        </Example>
        <Example label="Chargement">
          <Spinner label="Chargement d'exemple" />
          <Progress label="Envoi d'exemple" value={64} showValue className="w-56" />
          <Progress label="Traitement d'exemple" className="w-56" />
          <div className="flex w-56 flex-col gap-2">
            <Skeleton className="h-3 w-3/4" />
            <Skeleton className="h-3 w-1/2" />
          </div>
        </Example>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="flex flex-col gap-3">
            <Alert tone="info" title="Information">Message d&apos;exemple.</Alert>
            <Alert tone="success" title="Succès">Message d&apos;exemple.</Alert>
            <Alert tone="warning" title="Attention">Message d&apos;exemple.</Alert>
          </div>
          <EmptyState icon="library" title="État vide" description="Dit ce qui manque et la prochaine vraie étape." />
        </div>
      </Section>

      <Section id="ds-icons" title="Icônes">
        <ul aria-label="Icônes" className="grid grid-cols-3 gap-2 sm:grid-cols-6 lg:grid-cols-8">
          {iconNames.map((name) => (
            <li key={name} className="flex flex-col items-center gap-2 rounded-md border border-line bg-surface px-2 py-3">
              <Icon name={name} className="text-fg" />
              <span className="truncate font-mono text-2xs text-fg-subtle">{name}</span>
            </li>
          ))}
        </ul>
      </Section>
    </PageContainer>
  );
}
