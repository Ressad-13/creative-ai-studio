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
  ["surface-sunken", "Surface sunken"],
  ["surface", "Surface"],
  ["surface-raised", "Surface raised"],
  ["surface-hover", "Surface hover"],
  ["line", "Line"],
  ["line-strong", "Line strong"],
  ["fg", "Texte"],
  ["fg-muted", "Text muted"],
  ["fg-subtle", "Text subtle"],
  ["accent", "Accent"],
  ["accent-fg", "Accent text"],
  ["highlight", "Highlight"],
  ["success", "Success"],
  ["warning", "Attention"],
  ["danger", "Danger"],
  ["info", "Info"],
  ["focus-ring", "Focus ring"],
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
        eyebrow="Developer aid"
        title="Système de design"
        description="Tokens and shared components of the interface, in the current theme. Values in the demos below are examples, not real data."
        actions={<ThemeSegmented />}
      />

      <Section id="ds-colors" title="Color tokens">
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Color tokens">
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
            <CardTitle>Text contrast on surface (WCAG AA ≥ 4.5)</CardTitle>
          </CardHeader>
          <CardBody>
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4" aria-label="Contrast ratios">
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

      <Section id="ds-type" title="Typography">
        <Card>
          <CardBody className="flex flex-col gap-4 pt-5">
            <p className="text-display font-semibold text-fg">Display · Geist 40</p>
            <p className="text-title font-semibold text-fg">Title · Geist 28</p>
            <p className="text-heading font-semibold text-fg">Heading · Geist 20</p>
            <p className="text-base text-fg">Body · Geist 16. The quick brown fox jumps over the lazy dog.</p>
            <p className="text-sm text-fg-muted">Small · Geist 14. Secondary text and descriptions.</p>
            <p className="text-2xs font-semibold tracking-eyebrow text-fg-subtle uppercase">Eyebrow · 11 uppercase</p>
            <p className="font-mono text-sm text-fg">Mono · Geist Mono 14 · 1920 × 1080 · +0.35 EV</p>
            <p className="text-xs text-fg-subtle">
              Geist and Geist Mono, SIL Open Font License 1.1, self-hosted (public/fonts/geist).
            </p>
          </CardBody>
        </Card>
      </Section>

      <Section id="ds-scales" title="Radius, elevation and motion">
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
          Durations: <code className="font-mono text-fg">--duration-fast</code> 120 ms,{" "}
          <code className="font-mono text-fg">--duration-base</code> 180 ms,{" "}
          <code className="font-mono text-fg">--duration-slow</code> 280 ms. Easings:{" "}
          <code className="font-mono text-fg">ease-standard</code>, <code className="font-mono text-fg">ease-emphasized</code>,{" "}
          <code className="font-mono text-fg">ease-exit</code>. All motion stops under prefers-reduced-motion.
        </p>
      </Section>

      <Section id="ds-buttons" title="Buttons">
        <Example label="Variants">
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="outline">Outline</Button>
          <Button variant="subtle">Subtle</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Danger</Button>
          <Button variant="dangerOutline">Danger outline</Button>
        </Example>
        <Example label="Sizes, icons and states">
          <Button size="lg">Large</Button>
          <Button>Medium</Button>
          <Button size="sm">Small</Button>
          <Button>
            <Icon name="plus" size={18} />
            With icon
          </Button>
          <IconButton label="Annuler" variant="secondary">
            <Icon name="undo" size={18} />
          </IconButton>
          <IconButton label="More actions" size="iconSm">
            <Icon name="more" size={18} />
          </IconButton>
          <Button loading>Enregistrement</Button>
          <Button disabled>Disabled</Button>
        </Example>
      </Section>

      <Section id="ds-inputs" title="Inputs and controls">
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardBody className="flex flex-col gap-4 pt-5">
              <FormField id="ds-name" label="Nom du projet" hint="Example field." required>
                {(control) => <Input {...control} placeholder="Example: Lisbon series" />}
              </FormField>
              <FormField id="ds-error" label="E-mail" error="Enter a valid email address.">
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
                {(control) => <Textarea {...control} placeholder="Example notes" />}
              </FormField>
            </CardBody>
          </Card>
          <Card>
            <CardBody className="flex flex-col gap-5 pt-5">
              <Slider
                label="Exposure (example)"
                min={-100}
                max={100}
                value={exposure}
                onValueChange={setExposure}
                format={(value) => (value > 0 ? `+${value}` : String(value))}
              />
              <Switch checked={snap} onCheckedChange={setSnap} label="Snap to grid" description="Example setting." />
              <SegmentedControl
                label="Tool"
                value={tool}
                onValueChange={setTool}
                options={[
                  { value: "select", label: "Select" },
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
                  { value: "select", label: "Grid view", icon: "grid", iconOnly: true },
                  { value: "crop", label: "Layers view", icon: "layers", iconOnly: true },
                  { value: "adjust", label: "Adjustments view", icon: "sliders", iconOnly: true },
                ]}
              />
            </CardBody>
          </Card>
        </div>
      </Section>

      <Section id="ds-overlays" title="Menus, tooltips, dialogs and sheets">
        <Example label="Overlays">
          <Menu
            align="start"
            trigger={(props) => (
              <button type="button" {...props} className={buttonClasses({ variant: "secondary" })}>
                Actions
                <Icon name="chevronDown" size={16} />
              </button>
            )}
          >
            <MenuLabel>Example menu</MenuLabel>
            <MenuItem icon="copy" onSelect={() => toast.notify({ title: "Duplicate selected (example)" })}>
              Dupliquer
            </MenuItem>
            <MenuItem icon="pencil" onSelect={() => toast.notify({ title: "Rename selected (example)" })}>
              Renommer
            </MenuItem>
            <MenuItem icon="export" disabled>
              Exporter (indisponible)
            </MenuItem>
            <MenuSeparator />
            <MenuItem icon="trash" tone="danger" onSelect={() => toast.notify({ title: "Delete selected (example)" })}>
              Supprimer
            </MenuItem>
          </Menu>
          <Tooltip content="Tooltips add a hint; never essential information.">
            <Button variant="ghost">
              <Icon name="info" size={18} />
              Hover or focus me
            </Button>
          </Tooltip>
          <Button variant="secondary" onClick={() => setDialogOpen(true)}>
            Open dialog
          </Button>
          <Button variant="secondary" onClick={() => setSheetOpen(true)}>
            Open sheet
          </Button>
        </Example>
        <Example label="Notifications (live regions)">
          <Button variant="secondary" onClick={() => toast.notify({ title: "Saved (example)", tone: "success" })}>
            Success toast
          </Button>
          <Button variant="secondary" onClick={() => toast.notify({ title: "Example information", description: "Polite announcement." })}>
            Info toast
          </Button>
          <Button
            variant="secondary"
            onClick={() => toast.notify({ title: "Example error", description: "Assertive announcement; stays until dismissed.", tone: "danger" })}
          >
            Error toast
          </Button>
        </Example>
        <Dialog
          open={dialogOpen}
          onClose={() => setDialogOpen(false)}
          title="Example dialog"
          description="Native modal dialog: Escape closes it and focus returns to the button."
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
          title="Example sheet"
          description="Bottom sheet on phones, side panel on larger screens."
          footer={<Button onClick={() => setSheetOpen(false)}>Terminé</Button>}
        >
          <Slider label="Example value" value={exposure} min={-100} max={100} onValueChange={setExposure} />
        </Sheet>
      </Section>

      <Section id="ds-panels" title="Tabs and inspector panels">
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardBody className="pt-3">
              <Tabs value={tab} onValueChange={setTab}>
                <TabList label="Example inspector tabs">
                  <Tab value="adjust">Réglages</Tab>
                  <Tab value="layers">Calques</Tab>
                  <Tab value="history">Historique</Tab>
                </TabList>
                <TabPanel value="adjust">Adjustments panel (example).</TabPanel>
                <TabPanel value="layers">Layers panel (example).</TabPanel>
                <TabPanel value="history">History panel (example).</TabPanel>
              </Tabs>
            </CardBody>
          </Card>
          <Panel
            title="Panneau"
            actions={
              <IconButton label="Reset (example)" size="iconSm">
                <Icon name="restore" size={16} />
              </IconButton>
            }
          >
            <InspectorSection title="Light" meta="Example">
              <Slider label="Exposition" value={exposure} min={-100} max={100} onValueChange={setExposure} />
            </InspectorSection>
            <InspectorSection title="Couleur" defaultOpen={false}>
              <p className="text-sm text-fg-muted">Collapsed by default (example).</p>
            </InspectorSection>
          </Panel>
        </div>
      </Section>

      <Section id="ds-feedback" title="Status and feedback">
        <Example label="Badges and pills">
          <Badge>Neutral</Badge>
          <Badge tone="accent">Accent</Badge>
          <Badge tone="success">Success</Badge>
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
        <Example label="Loading">
          <Spinner label="Loading example" />
          <Progress label="Example upload" value={64} showValue className="w-56" />
          <Progress label="Example processing" className="w-56" />
          <div className="flex w-56 flex-col gap-2">
            <Skeleton className="h-3 w-3/4" />
            <Skeleton className="h-3 w-1/2" />
          </div>
        </Example>
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="flex flex-col gap-3">
            <Alert tone="info" title="Information">Example message.</Alert>
            <Alert tone="success" title="Success">Example message.</Alert>
            <Alert tone="warning" title="Attention">Example message.</Alert>
          </div>
          <EmptyState icon="library" title="Empty state" description="Says what is missing and the next real step." />
        </div>
      </Section>

      <Section id="ds-icons" title="Icons">
        <ul aria-label="Icons" className="grid grid-cols-3 gap-2 sm:grid-cols-6 lg:grid-cols-8">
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
