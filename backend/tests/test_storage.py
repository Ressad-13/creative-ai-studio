import os

import pytest

from app.services.storage import (
    InvalidKeyError,
    LocalStorage,
    ObjectNotFoundError,
    OffsetMismatchError,
    get_storage,
    validate_key,
)


@pytest.fixture
def storage(tmp_path):
    return LocalStorage(tmp_path / "root")


def test_append_read_size_exists_delete(storage):
    key = "media/abc/def/original"
    assert not storage.exists(key)
    assert storage.append(key, 0, b"hello ") == 6
    assert storage.append(key, 6, b"world") == 11
    assert storage.size(key) == 11
    assert storage.exists(key)
    assert b"".join(storage.read_range(key)) == b"hello world"
    assert b"".join(storage.read_range(key, 6, 3)) == b"wor"
    assert b"".join(storage.read_range(key, 6)) == b"world"
    with storage.open(key) as handle:
        handle.seek(-5, os.SEEK_END)
        assert handle.read() == b"world"
    assert storage.delete(key) is True
    assert storage.delete(key) is False
    assert not storage.exists(key)
    # Empty directories are removed, the root stays.
    assert storage.root.is_dir()
    assert list(storage.root.iterdir()) == []


def test_files_are_private(storage):
    storage.append("media/a/b/original", 0, b"x")
    path = storage.path_for("media/a/b/original")
    assert path.stat().st_mode & 0o077 == 0
    assert path.parent.stat().st_mode & 0o077 == 0


def test_append_must_start_at_the_current_size(storage):
    storage.append("k/original", 0, b"abc")
    with pytest.raises(OffsetMismatchError) as error:
        storage.append("k/original", 1, b"zz")
    assert error.value.actual == 3
    with pytest.raises(OffsetMismatchError):
        storage.append("k/new", 5, b"zz")
    assert b"".join(storage.read_range("k/original")) == b"abc"


def test_put_replaces_the_object(storage):
    storage.put("t/thumbnail.jpg", b"one")
    storage.put("t/thumbnail.jpg", b"two!")
    assert storage.size("t/thumbnail.jpg") == 4
    assert not storage.exists("t/thumbnail.jpg.tmp")


def test_missing_objects(storage):
    with pytest.raises(ObjectNotFoundError):
        storage.size("missing/key")
    with pytest.raises(ObjectNotFoundError):
        storage.read_range("missing/key")
    with pytest.raises(ObjectNotFoundError), storage.open("missing/key"):
        pass


@pytest.mark.parametrize(
    "key",
    [
        "",
        "../escape",
        "a/../../escape",
        "a/./b",
        "/etc/passwd",
        "a//b",
        "a\\..\\b",
        "a/b/",
        "A/upper",
        "a/b\x00c",
        "..",
        ".hidden",
        "a/" + "x" * 600,
    ],
)
def test_path_traversal_and_malformed_keys_are_refused(storage, key):
    with pytest.raises(InvalidKeyError):
        validate_key(key)
    for operation in (
        lambda: storage.append(key, 0, b"x"),
        lambda: storage.put(key, b"x"),
        lambda: storage.size(key),
        lambda: storage.exists(key),
        lambda: storage.delete(key),
        lambda: storage.read_range(key),
    ):
        with pytest.raises(InvalidKeyError):
            operation()
    assert not (storage.root.parent / "escape").exists()


def test_symlink_out_of_the_root_is_refused(storage, tmp_path):
    outside = tmp_path / "outside"
    outside.mkdir()
    storage.root.mkdir(parents=True)
    (storage.root / "link").symlink_to(outside, target_is_directory=True)
    with pytest.raises(InvalidKeyError):
        storage.append("link/original", 0, b"x")
    assert list(outside.iterdir()) == []


def test_get_storage_uses_the_configured_path(settings):
    storage = get_storage(settings)
    assert isinstance(storage, LocalStorage)
    assert storage.root == settings.media_storage_path.resolve()


def test_list_objects_lists_regular_files_under_a_prefix(storage, tmp_path):
    import time

    storage.put("media/a/b/original", b"abc")
    storage.put("media/a/c/thumbnail.jpg", b"t")
    storage.put("other/x", b"x")
    moment = time.time() - 3600
    os.utime(storage.path_for("media/a/b/original"), (moment, moment))
    outside = tmp_path / "outside"
    outside.write_bytes(b"secret")
    (storage.root / "media" / "a" / "link").symlink_to(outside)

    listed = {item.key: item for item in storage.list_objects("media")}
    assert set(listed) == {"media/a/b/original", "media/a/c/thumbnail.jpg"}
    assert listed["media/a/b/original"].size == 3
    assert abs(listed["media/a/b/original"].modified_at.timestamp() - moment) < 2
    assert list(storage.list_objects("missing")) == []
