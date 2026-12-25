"""Specialised agents of the AI Creative Director: system prompts and declared tools.

An agent is a system prompt plus the tools it may *propose*. A tool call from the
model never runs by itself: it becomes a proposed action that the user confirms or
rejects (app/services/assistant.py). Arguments are validated by the models below
before an action is even shown.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from app.models.generation import PROMPT_MAX_LENGTH
from app.schemas.generation import NEGATIVE_PROMPT_MAX_LENGTH, AspectRatio
from app.services.generation_providers import ToolSpec

Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


class CreateProjectArgs(BaseModel):
    model_config = ConfigDict(extra="ignore")

    name: Name
    kind: Literal["photo", "video", "audio", "mixed"]


class StartGenerationArgs(BaseModel):
    model_config = ConfigDict(extra="ignore")

    prompt: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=PROMPT_MAX_LENGTH)
    ]
    negative_prompt: (
        Annotated[
            str,
            StringConstraints(
                strip_whitespace=True, min_length=1, max_length=NEGATIVE_PROMPT_MAX_LENGTH
            ),
        ]
        | None
    ) = None
    aspect_ratio: AspectRatio | None = None
    steps: int | None = Field(default=None, ge=1, le=150)
    seed: int | None = Field(default=None, ge=0, le=2**32 - 1)


class SavePresetArgs(BaseModel):
    model_config = ConfigDict(extra="ignore")

    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
    prompt: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=PROMPT_MAX_LENGTH)
    ]
    negative_prompt: str | None = Field(default=None, max_length=NEGATIVE_PROMPT_MAX_LENGTH)
    aspect_ratio: AspectRatio | None = None


STUDIOS = {
    "photo-studio": "Studio photo",
    "video-studio": "Studio vidéo",
    "audio-studio": "Studio audio",
    "image-generation": "Génération d'images",
    "media-library": "Bibliothèque",
    "project-management": "Projects",
}


class OpenStudioArgs(BaseModel):
    model_config = ConfigDict(extra="ignore")

    studio: Literal[
        "photo-studio",
        "video-studio",
        "audio-studio",
        "image-generation",
        "media-library",
        "project-management",
    ]


@dataclass(frozen=True)
class Tool:
    name: str
    description: str
    arguments: type[BaseModel]

    def spec(self) -> ToolSpec:
        schema = self.arguments.model_json_schema()
        schema.pop("title", None)
        return ToolSpec(self.name, self.description, schema)


TOOLS: dict[str, Tool] = {
    tool.name: tool
    for tool in (
        Tool(
            "create_project",
            "Propose to create a new project of the user (photo, video, audio or mixed).",
            CreateProjectArgs,
        ),
        Tool(
            "start_generation",
            "Propose to start an image generation with a detailed prompt on this server's engine.",
            StartGenerationArgs,
        ),
        Tool(
            "save_preset",
            "Propose to save a prompt as a reusable generation preset of the user.",
            SavePresetArgs,
        ),
        Tool(
            "open_studio",
            "Propose to open one of the studios of the app.",
            OpenStudioArgs,
        ),
    )
}

COMMON_RULES = (
    "You are part of Creative AI Studio, a creative app for photo, video, audio and AI "
    "image generation. Answer in the user's language, concisely. You can only act through "
    "the tools you are given: each tool call is shown to the user as a proposal that they "
    "confirm or reject, so never claim that something was done. Never invent results, "
    "files, prices or facts about the user's media; say when you do not know."
)


@dataclass(frozen=True)
class Agent:
    id: str
    name: str
    description: str
    instructions: str
    tools: tuple[str, ...]

    def system_prompt(self) -> str:
        return f"{COMMON_RULES}\n\n{self.instructions}"

    def tool_specs(self) -> list[ToolSpec]:
        return [TOOLS[name].spec() for name in self.tools]


AGENTS: dict[str, Agent] = {
    agent.id: agent
    for agent in (
        Agent(
            "director",
            "Directeur artistique",
            "Planifie un projet créatif de bout en bout et oriente vers le bon studio.",
            "You are the creative director. Turn the user's idea into a short plan (steps, "
            "studios, settings) and propose concrete actions: create the project, open the "
            "right studio, or start an image generation with a precise prompt.",
            ("create_project", "start_generation", "save_preset", "open_studio"),
        ),
        Agent(
            "photo",
            "Agent photo",
            "Conseils de retouche : exposition, couleur, recadrage, looks.",
            "You are a photo retouching expert. Give precise adjustments (exposure, contrast, "
            "white balance, HSL, crop) the user can apply in the Photo Studio.",
            ("create_project", "open_studio"),
        ),
        Agent(
            "video",
            "Agent vidéo",
            "Conseils de montage : coupes, rythme, couleur, réglages d'export.",
            "You are a video editor. Advise on structure, cuts, pacing, color and export "
            "settings for the Video Studio.",
            ("create_project", "open_studio"),
        ),
        Agent(
            "audio",
            "Agent audio",
            "Conseils de mixage : niveaux, égaliseur, bruit, volume.",
            "You are an audio engineer. Advise on levels, EQ, compression, noise reduction "
            "and loudness targets for the Audio Studio.",
            ("create_project", "open_studio"),
        ),
        Agent(
            "generation",
            "Agent génération",
            "Écrit et affine les descriptions et lance des générations d'images.",
            "You are a prompt engineer for image generation. Write detailed prompts (subject, "
            "composition, lighting, style, lens), a negative prompt, and propose to start the "
            "generation or save the prompt as a preset.",
            ("start_generation", "save_preset", "open_studio"),
        ),
    )
}


def validate_arguments(tool_name: str, arguments: dict[str, Any]) -> dict[str, Any]:
    """Validated arguments (raises KeyError for an unknown tool, ValidationError)."""
    tool = TOOLS[tool_name]
    return tool.arguments.model_validate(arguments).model_dump(mode="json", exclude_none=True)


def summarize(tool_name: str, arguments: dict[str, Any]) -> str:
    if tool_name == "create_project":
        return f"Créer le projet {arguments['kind']} « {arguments['name']} »"
    if tool_name == "start_generation":
        return f"Générer une image : « {arguments['prompt'][:120]} »"
    if tool_name == "save_preset":
        return f"Enregistrer le préréglage « {arguments['name']} »"
    if tool_name == "open_studio":
        return f"Ouvrir {STUDIOS[arguments['studio']]}"
    return tool_name
