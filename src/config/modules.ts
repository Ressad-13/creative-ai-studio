import type { ModuleDefinition, ModuleGroup, ModuleStatus } from "@/types/module";

/**
 * Central registry of application modules.
 *
 * This is the single source of truth for navigation, the dashboard and module
 * routes. Statuses must reflect the real state of the codebase: Photo Studio is
 * "in_progress" (import, viewer, non-destructive edits with undo/redo; no export,
 * layers or AI tools yet); Audio Studio is "in_progress" (waveform, gain, fades,
 * trim, regions, preview playback; no export or effects); Video Studio is
 * "in_progress" (multitrack timeline, clip edits, browser preview; no export,
 * effects or transitions); the other creative
 * modules are "not_started" (Image Generation has a page, but no engine is
 * configured on any server, so nothing can be generated).
 * Capability lists describe planned scope (FEATURES.md), not working features.
 * roadmapPhase follows the 7-phase ROADMAP.md (revised 2026-12-06): 2 web
 * application, 5 photo/video/audio studios, 6 AI and advanced processing.
 */
export const modules = [
  {
    id: "photo-studio",
    name: "Studio photo",
    summary: "Retouche d'image professionnelle non destructive.",
    group: "create",
    icon: "photo",
    status: "in_progress",
    roadmapPhase: 5,
    plannedCapabilities: [
      "Recadrage, rotation, redimensionnement et transformations",
      "Exposition, balance des blancs, courbes et TSL",
      "Calques, masques et sélections",
      "Restauration, suppression du fond et d'objets",
      "Verrouillage des visages et des zones protégées",
    ],
  },
  {
    id: "video-studio",
    name: "Studio vidéo",
    summary: "Montage multipiste et rendu.",
    group: "create",
    icon: "video",
    status: "in_progress",
    roadmapPhase: 5,
    plannedCapabilities: [
      "Timeline vidéo et audio multipiste",
      "Découpe, coupure, transitions et images clés",
      "Correction colorimétrique et stabilisation",
      "Rendu FFmpeg en MP4, MOV et WebM",
    ],
  },
  {
    id: "audio-studio",
    name: "Studio audio",
    summary: "Montage, traitement et synchronisation du son.",
    group: "create",
    icon: "audio",
    status: "in_progress",
    roadmapPhase: 5,
    plannedCapabilities: [
      "Forme d'onde et montage multipiste",
      "Égaliseur, compression et limiteur",
      "Réduction du bruit et amélioration de la voix",
      "Tempo et détection des temps",
    ],
  },
  {
    id: "color-grading",
    name: "Étalonnage",
    summary: "Correction et étalonnage des couleurs.",
    group: "create",
    icon: "color",
    status: "in_progress",
    roadmapPhase: 5,
    plannedCapabilities: [
      "Roues de couleur pour les ombres, les tons moyens et les hautes lumières",
      "Looks intégrés et import de LUT .cube",
      "Histogramme, forme d'onde et vecteurscope",
      "Looks LUT sur les clips vidéo",
    ],
  },
  {
    id: "image-generation",
    name: "Génération d'images",
    summary: "Génération d'images à partir d'un texte ou d'une image.",
    group: "generate",
    icon: "sparkles",
    status: "in_progress",
    roadmapPhase: 6,
    plannedCapabilities: [
      "Texte vers image et image vers image",
      "Retouche et extension d'image",
      "Images de référence et contrôle de la composition",
      "Historique des générations et gestion des descriptions",
    ],
  },
  {
    id: "video-generation",
    name: "Vidéo IA",
    summary: "Génération de vidéos à partir d'un texte ou d'une image.",
    group: "generate",
    icon: "clapper",
    status: "blocked",
    blocker:
      "Générer une vidéo demande de gros modèles d'IA (plusieurs Go) sur des cartes graphiques puissantes. Ils ne peuvent pas tourner sur un téléphone, et tous les modèles vidéo hébergés sont payants. Avec un budget à zéro, ce module reste fermé plutôt que d'afficher de faux résultats. Il pourra ouvrir avec ton accord pour un service payant, ou quand un modèle gratuit assez léger pour un téléphone existera.",
    roadmapPhase: 6,
    plannedCapabilities: [
      "Texte vers vidéo et image vers vidéo",
      "Contrôle de la première et de la dernière image",
      "Contrôle du mouvement et du style",
      "Prolongation et amélioration de vidéos",
    ],
  },
  {
    id: "ai-assistant",
    name: "Assistant créatif",
    summary: "Pilote de vrais outils en langage naturel.",
    group: "generate",
    icon: "assistant",
    status: "in_progress",
    roadmapPhase: 6,
    plannedCapabilities: [
      "Compréhension des consignes et analyse des médias",
      "Plans d'exécution avec vérification des paramètres",
      "Validation des actions sensibles ou payantes",
      "Suivi de la progression et historique des opérations",
    ],
  },
  {
    id: "workflow-studio",
    name: "Automatisations",
    summary: "Chaînes de traitements qui modifient vraiment tes images.",
    group: "generate",
    icon: "layers",
    status: "in_progress",
    roadmapPhase: 6,
    plannedCapabilities: [
      "Éditeur visuel de chaînes avec vérification",
      "Taille, recadrage, rotation, format, réglages et filigrane sur les images",
      "Exécutions avec état de chaque étape, journal, annulation et reprise",
      "Automatisation à l'import",
    ],
  },
  {
    id: "media-library",
    name: "Bibliothèque",
    summary: "Importer, ranger et chercher tes médias.",
    group: "manage",
    icon: "library",
    status: "in_progress",
    roadmapPhase: 2,
    plannedCapabilities: [
      "Import de médias avec vérification",
      "Métadonnées, miniatures et aperçus",
      "Dossiers, étiquettes et recherche",
    ],
  },
  {
    id: "project-management",
    name: "Projets",
    summary: "Créer, enregistrer et rouvrir des projets.",
    group: "manage",
    icon: "projects",
    status: "in_progress",
    roadmapPhase: 2,
    plannedCapabilities: [
      "Création, duplication et suppression de projets",
      "Enregistrement automatique et historique des versions",
      "Projets récents et miniatures",
    ],
  },
  {
    id: "export-center",
    name: "Exporter",
    summary: "Files de rendu et préréglages d'export.",
    group: "manage",
    icon: "export",
    status: "in_progress",
    roadmapPhase: 5,
    plannedCapabilities: [
      "Préréglages d'export image, vidéo et audio, plus les tiens",
      "Résolution, images par seconde, débit, fréquence et profondeur",
      "File de rendu avec progression et annulation",
      "Télécharger ou enregistrer les résultats dans la bibliothèque",
    ],
  },
  {
    id: "model-manager",
    name: "Outils sur l'appareil",
    summary: "Modèles, licences et vérification de l'appareil.",
    group: "system",
    icon: "chip",
    status: "in_progress",
    roadmapPhase: 6,
    plannedCapabilities: [
      "Modèles ouverts gratuits, avec leurs licences",
      "Téléchargement, usage hors ligne et suppression sur l'appareil",
      "Vérification de WebGPU, WebAssembly et du stockage",
      "Détourage, agrandissement ×2 et sous-titres automatiques",
    ],
  },
] as const satisfies readonly ModuleDefinition[];

/** True when the module has a working engine (it is not "not started" or "blocked"). */
export function moduleWorks(module: Pick<ModuleDefinition, "status">): boolean {
  return module.status !== "not_started" && module.status !== "blocked";
}

export type ModuleId = (typeof modules)[number]["id"];

export function getModule(id: string): ModuleDefinition | undefined {
  return modules.find((module) => module.id === id);
}

export const moduleGroupLabels: Record<ModuleGroup, string> = {
  workspace: "Espace de travail",
  create: "Créer",
  generate: "Générer",
  manage: "Gérer",
  system: "Système",
};

export const moduleStatusLabels: Record<ModuleStatus, string> = {
  not_started: "Pas commencé",
  in_progress: "En cours",
  implemented: "Fait",
  testing: "Testing",
  completed: "Disponible",
  blocked: "Bloqué",
};
