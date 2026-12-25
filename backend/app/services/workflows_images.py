"""Image operations of the workflow nodes, with Pillow (images only).

Every function receives and returns a ``Picture``: a decoded Pillow image and
the format it is encoded in between nodes (``jpeg``, ``png`` or ``webp``) with
its quality. Nothing here touches the database or the storage. Videos, audio,
HEIC/HEIF and camera RAW files are never decoded on the server: a media input of
those types is refused before any work (``unsupported_input``).

Errors are ``ImageOperationError`` with a stable code; the engine turns them into
the failure of the node.
"""

from __future__ import annotations

import io
import warnings
from dataclasses import dataclass
from typing import BinaryIO

from PIL import Image, ImageDraw, ImageEnhance, ImageFont, ImageOps, UnidentifiedImageError

from app.services.previews import MAX_IMAGE_PIXELS

FORMATS = {"jpeg": "JPEG", "png": "PNG", "webp": "WEBP"}
CONTENT_TYPES = {"jpeg": "image/jpeg", "png": "image/png", "webp": "image/webp"}
EXTENSIONS = {"jpeg": "jpg", "png": "png", "webp": "webp"}
# Formats a media input can be decoded from, and the format it keeps.
INPUT_FORMATS = {
    "image/jpeg": "jpeg",
    "image/png": "png",
    "image/webp": "webp",
    # TIFF is decoded, then carried as PNG (lossless).
    "image/tiff": "png",
}
DEFAULT_QUALITY = 90


class ImageOperationError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass
class Picture:
    image: Image.Image
    format: str = "png"
    quality: int = DEFAULT_QUALITY

    @property
    def width(self) -> int:
        return self.image.width

    @property
    def height(self) -> int:
        return self.image.height


def _check_pixels(width: int, height: int) -> None:
    if width * height > MAX_IMAGE_PIXELS:
        raise ImageOperationError("image_too_large", "L'image aurait trop de pixels.")


def decode(source: BinaryIO | bytes, fmt: str, quality: int = DEFAULT_QUALITY) -> Picture:
    """Decode an image file (EXIF orientation applied), refusing decompression bombs."""
    if isinstance(source, bytes):
        source = io.BytesIO(source)
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(source) as opened:
                _check_pixels(opened.width, opened.height)
                image = ImageOps.exif_transpose(opened)
                image.load()
    except ImageOperationError:
        raise
    except (Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise ImageOperationError("image_too_large", "L'image a trop de pixels.") from exc
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError) as exc:
        raise ImageOperationError("invalid_image", "L'image ne peut pas être décodée.") from exc
    if image.mode not in ("RGB", "RGBA", "L", "LA"):
        has_alpha = image.mode in ("P", "PA") and "transparency" in image.info or "A" in image.mode
        image = image.convert("RGBA" if has_alpha else "RGB")
    return Picture(image, fmt, quality)


def _flatten(image: Image.Image) -> Image.Image:
    """RGB image, transparent areas on white (JPEG has no alpha channel)."""
    if image.mode in ("RGBA", "LA"):
        rgba = image.convert("RGBA")
        background = Image.new("RGB", rgba.size, (255, 255, 255))
        background.paste(rgba, mask=rgba.getchannel("A"))
        return background
    return image.convert("RGB")


def encode(picture: Picture) -> bytes:
    output = io.BytesIO()
    image = picture.image
    if picture.format == "jpeg":
        _flatten(image).save(output, "JPEG", quality=picture.quality, optimize=True)
    elif picture.format == "webp":
        image.save(output, "WEBP", quality=picture.quality)
    else:
        image.save(output, "PNG", optimize=True)
    return output.getvalue()


def resize(picture: Picture, width: int | None, height: int | None, mode: str) -> Picture:
    source_w, source_h = picture.width, picture.height
    if mode == "exact" and width and height:
        target = (int(width), int(height))
    elif width and height:
        scale = min(width / source_w, height / source_h)
        target = (max(1, round(source_w * scale)), max(1, round(source_h * scale)))
    elif width:
        target = (int(width), max(1, round(source_h * width / source_w)))
    elif height:
        target = (max(1, round(source_w * height / source_h)), int(height))
    else:
        raise ImageOperationError("invalid_params", "Indique une largeur ou une hauteur.")
    _check_pixels(*target)
    resized = picture.image.resize(target, Image.Resampling.LANCZOS)
    return Picture(resized, picture.format, picture.quality)


def crop(picture: Picture, left: int, top: int, width: int, height: int) -> Picture:
    left, top, width, height = int(left), int(top), int(width), int(height)
    if left + width > picture.width or top + height > picture.height:
        raise ImageOperationError(
            "crop_out_of_bounds",
            f"Le rectangle de recadrage dépasse l'image ({picture.width} × {picture.height} px).",
        )
    cropped = picture.image.crop((left, top, left + width, top + height))
    return Picture(cropped, picture.format, picture.quality)


def rotate(picture: Picture, angle: float, expand: bool) -> Picture:
    angle = float(angle) % 360
    image = picture.image
    if angle == 0:
        rotated = image.copy()
    elif angle in (90.0, 180.0, 270.0):
        transpose = {
            90.0: Image.Transpose.ROTATE_90,
            180.0: Image.Transpose.ROTATE_180,
            270.0: Image.Transpose.ROTATE_270,
        }[angle]
        rotated = image.transpose(transpose)
    else:
        if image.mode in ("RGBA", "LA"):
            fill: int | tuple[int, ...] = (255, 255, 255, 0) if image.mode == "RGBA" else (255, 0)
        else:
            fill = 255 if image.mode == "L" else (255, 255, 255)
        rotated = image.rotate(
            angle, resample=Image.Resampling.BICUBIC, expand=bool(expand), fillcolor=fill
        )
        _check_pixels(rotated.width, rotated.height)
    return Picture(rotated, picture.format, picture.quality)


def convert(picture: Picture, fmt: str, quality: int | None) -> Picture:
    if fmt not in FORMATS:
        raise ImageOperationError("invalid_params", "Format de sortie inconnu.")
    quality = int(quality or DEFAULT_QUALITY)
    image = _flatten(picture.image) if fmt == "jpeg" else picture.image.copy()
    # Encode and decode once, so the next steps see exactly what the format keeps.
    converted = Picture(image, fmt, quality)
    return decode(encode(converted), fmt, quality)


def adjust(picture: Picture, brightness: float, contrast: float, saturation: float) -> Picture:
    image = picture.image
    alpha = image.getchannel("A") if image.mode in ("RGBA", "LA") else None
    working = image.convert("RGB") if image.mode not in ("RGB", "L") else image
    if float(brightness) != 1:
        working = ImageEnhance.Brightness(working).enhance(float(brightness))
    if float(contrast) != 1:
        working = ImageEnhance.Contrast(working).enhance(float(contrast))
    if float(saturation) != 1 and working.mode == "RGB":
        working = ImageEnhance.Color(working).enhance(float(saturation))
    if alpha is not None:
        working = working.convert("RGBA")
        working.putalpha(alpha)
    elif working is image:
        working = image.copy()
    return Picture(working, picture.format, picture.quality)


def watermark(
    picture: Picture, text: str, position: str, opacity: int, size: int, color: str
) -> Picture:
    text = text.strip()
    if not text:
        raise ImageOperationError("invalid_params", "Le texte du filigrane est vide.")
    base = picture.image.convert("RGBA")
    font_size = max(8, round(min(base.width, base.height) * int(size) / 100))
    font = ImageFont.load_default(size=font_size)
    layer = Image.new("RGBA", base.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    left, top, right, bottom = draw.textbbox((0, 0), text, font=font)
    text_w, text_h = right - left, bottom - top
    margin = max(4, font_size // 2)
    x = {
        "top_left": margin,
        "bottom_left": margin,
        "top_right": base.width - text_w - margin,
        "bottom_right": base.width - text_w - margin,
        "center": (base.width - text_w) // 2,
    }[position]
    y = {
        "top_left": margin,
        "top_right": margin,
        "bottom_left": base.height - text_h - margin,
        "bottom_right": base.height - text_h - margin,
        "center": (base.height - text_h) // 2,
    }[position]
    rgb = (255, 255, 255) if color == "white" else (0, 0, 0)
    draw.text((x - left, y - top), text, font=font, fill=(*rgb, round(255 * int(opacity) / 100)))
    combined = Image.alpha_composite(base, layer)
    if picture.image.mode not in ("RGBA", "LA"):
        combined = combined.convert("RGB")
    return Picture(combined, picture.format, picture.quality)
