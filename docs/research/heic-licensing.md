# HEIC/HEIF support: licenses and patents (research for owner decision D3)

Status: research note, 2026-12-07. Not legal advice and not a decision. Today the
backend accepts HEIC/HEIF uploads but makes no thumbnail for them (job result
`{"thumbnail": "unsupported_type"}`, changes/backend-media-library.md). Nothing is
integrated by this note.

## Sources and how they were read (2026-12-07)

* libheif: https://github.com/strukturag/libheif , commit 12a259a (2026-10-26), project
  version 1.23.7 (CMakeLists.txt); files COPYING, README.md.
* libde265: https://github.com/strukturag/libde265 , commit 4fb298e (2026-09-30), COPYING.
* pillow-heif: https://github.com/bigcat88/pillow_heif , commit fa3f436 (2026-11-25),
  README.md, LICENSES_bundled.txt, libheif/build_libs.py, docs/installation.rst; PyPI
  metadata https://pypi.org/pypi/pillow-heif/json (version 1.9.0, BSD-3-Clause); two
  wheels downloaded from files.pythonhosted.org and unpacked:
  `pillow_heif-1.9.0-cp313-cp313-manylinux_2_27_x86_64.manylinux_2_28_x86_64.whl` and
  `pillow_heif-1.9.0-cp313-cp313-macosx_11_0_arm64.whl`.
* Pillow 13.0.0 as installed in backend/.venv (inspected with PIL.features and
  PIL._avif; the `pillow.libs` directory of the wheel listed).
* Apple documentation (JSON API of developer.apple.com, readable):
  https://developer.apple.com/documentation/imageio ,
  https://developer.apple.com/documentation/imageio/cgimagesourcecreatethumbnailatindex(_:_:_:) ,
  https://developer.apple.com/documentation/imageio/cgimagesourcecopytypeidentifiers() .
* HEVC patent pools: pages blocked (accessadvance.com, via-la.com); only search results
  were read, see ffmpeg-licensing.md section 4.

## libheif and its codecs

* libheif COPYING/README: "The library `libheif` is distributed under the terms of the
  GNU Lesser General Public License" (LGPL-3.0); sample applications and the Go and C++
  wrappers are MIT.
* HEIC decoding uses **libde265** by default ("For HEIC, libde265 is used by default for
  decoding and x265 for encoding"); libde265 is LGPL (COPYING: "distributed under the
  terms of the GNU Lesser General Public License", samples MIT).
* Encoding uses **x265 (GPL-2.0)**; README: "note that x265 is GPL. An alternative to
  x265 is kvazaar (BSD)."
* Codecs can be built as separate **plugins** loaded at run time
  (`WITH_{codec}_PLUGIN`, `ENABLE_PLUGIN_LOADING`); README: "If you do not want to
  distribute some of these plugins (e.g. HEIC), you can omit packaging these." A
  **decode-only LGPL build** is therefore libheif + libde265 without x265.
* Maintenance warning in the README ("Project status (October 2026)"): libheif and
  libde265 are maintained by a single developer and "89 security advisories had to be
  investigated, fixed and released in 2026 alone". Decoding untrusted uploads with them
  needs prompt updates and sandboxing.

## pillow-heif: what each wheel bundles (inspected)

| Wheel (1.9.0) | Bundled native libraries |
|---|---|
| manylinux x86_64, cp313 | `pillow_heif.libs/libheif-…so.1.23.7`, `libde265-…so.0.2.3`, **`libx265-…so.217`** (22.9 MB) |
| macOS arm64, cp313 | `.dylibs/libheif.1.23.7.dylib`, `libde265.0.2.3.dylib`, **`libx265.217.dylib`** |

No libaom/dav1d is bundled in 1.9.0 (AVIF is not handled by pillow-heif any more).
The wheel's `LICENSES_bundled.txt` says: "The "pillow-heif" source code is licensed under
the BSD-3-Clause license ... License for "pillow-heif" binary wheels: **GPLv2**, due to
base library licenses", listing libheif v1.23.7 (LGPLv3), libde265 v1.1.3 (LGPLv3),
x265 4.3 (GPLv2) and, for Windows wheels only, the MinGW-w64 runtime.

Consequences: the PyPI wheels must be treated as **GPL-2.0** binaries. Running them on
our own server is not distribution (no source-offer duty); shipping them in an image or
product given to others brings GPL-2.0 obligations. The lighter decode-only variant
**pi-heif is discontinued** (pillow-heif README: final release 1.4.0, bundles libheif
1.23.0 "affected by CVE-2026-84383 ... a heap buffer overflow that can be triggered by
decoding a crafted HEIC file"): do not use it. A decode-only pillow-heif would have to be
built from source without x265 (libheif/build_libs.py builds x265 unconditionally today:
it would need a patched build), and pillow-heif would be a new Python dependency.

## Pillow already handles AVIF (not HEIC)

Pillow 13.0.0 in backend/.venv: `features.check("avif")` is True, libavif 1.4.2 is
bundled (`pillow.libs/libavif-….so.16.4.2`), with **dav1d** for decoding and **aom** for
encoding (`_avif.codec_versions()`: "dav1d [dec]:1.5.3, aom [enc]:3.14.1"). AV1 is
royalty-free (AOMedia), dav1d is BSD-2-Clause, so AVIF thumbnails need no new
dependency. Pillow has no HEIC decoder.

## HEVC patents

HEIC images are HEVC-coded. HEVC patents are licensed by pools (Access Advance; the
former Via LA HEVC/VVC program now administered by Access Advance, according to search
results) and by independent holders; royalties target decoder/encoder products. Whether a
server that decodes HEIC uploads to make thumbnails needs a license is **unclear** and
jurisdiction-dependent (pages could not be read; see ffmpeg-licensing.md section 4).
Apple devices decode and encode HEVC with Apple's own licensed implementation.

## iOS native decoding (ImageIO)

ImageIO "allows applications to read and write most image file formats";
`CGImageSourceCreateThumbnailAtIndex` "creates a thumbnail version of the image at the
specified index in an image source", and `CGImageSourceCopyTypeIdentifiers()` returns
the supported types (HEIC/`public.heic` on current iOS: to be confirmed on the device,
not verifiable on Linux). The iOS app can therefore, with no extra library or license:

* create the thumbnail itself and upload it with the original (as for video, see
  ffmpeg-licensing.md option 1), and/or
* upload an additional JPEG rendition for the web (PhotosPicker can also deliver a
  compatible representation), while keeping the HEIC original untouched.

## Options

1. **Client-side (recommended now)**: the iPhone app makes the HEIC thumbnail with
   ImageIO and uploads it; optionally a JPEG preview rendition for web display. Server:
   no HEVC code, no new dependency, no patent exposure. Web uploads of HEIC (rare outside
   Apple devices) get no preview, or the browser converts where it can (Safari decodes
   HEIC; other browsers generally do not).
2. **Server decode-only LGPL**: libheif + libde265 built from source without x265,
   called from a sandboxed subprocess (e.g. libheif's `heif-dec`/`heif-thumbnailer`
   sample tools, MIT) with time and memory limits, kept up to date (frequent advisories).
   License: LGPL-3.0 for the libraries (no duty while not distributed). Patent question:
   unclear.
3. **pillow-heif PyPI wheels**: simplest, but GPL-2.0 binaries (x265 inside), a new
   dependency, and the same HEVC patent question. Acceptable only on our own servers and
   with the coordinator's approval; not for anything distributed.

## Safest option for us

Option 1: decode HEIC only on Apple devices (ImageIO) and send the server a thumbnail
(and, if needed, a JPEG preview) with the original. It needs a small API addition
(client-supplied thumbnail, see native-api-contracts.md). If server-side HEIC decoding
becomes necessary, prefer option 2 (LGPL, decode-only, sandboxed) after a patent review,
rather than the GPL pillow-heif wheels.
