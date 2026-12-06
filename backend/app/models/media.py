"""Media files of the library (backend-media track).

``project_id`` optionally attaches the media to one of its owner's projects;
deleting the project permanently keeps the media in the library (SET NULL).
"""

import uuid

from sqlalchemy import BigInteger, ForeignKey, Index, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, Timestamps, UUIDPrimaryKey

MEDIA_STATUSES = ("pending_upload", "processing", "ready", "failed")


class Media(UUIDPrimaryKey, Timestamps, Base):
    __tablename__ = "media"
    __table_args__ = (Index("ix_media_owner_id_created_at", "owner_id", "created_at"),)

    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    project_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("projects.id", ondelete="SET NULL"), default=None, index=True
    )
    # Sanitized display name; never used to build a storage path.
    filename: Mapped[str] = mapped_column(String(255))
    content_type: Mapped[str] = mapped_column(String(100))
    size_bytes: Mapped[int] = mapped_column(BigInteger)
    checksum_sha256: Mapped[str] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(20), default="pending_upload")
    received_bytes: Mapped[int] = mapped_column(BigInteger, default=0)
    # Server-generated storage keys (app/services/storage.py).
    storage_key: Mapped[str] = mapped_column(String(512))
    thumbnail_key: Mapped[str | None] = mapped_column(String(512), default=None)
    width: Mapped[int | None] = mapped_column(default=None)
    height: Mapped[int | None] = mapped_column(default=None)
    duration_ms: Mapped[int | None] = mapped_column(BigInteger, default=None)
    version: Mapped[int] = mapped_column(default=1)

    @property
    def thumbnail_available(self) -> bool:
        return self.thumbnail_key is not None
