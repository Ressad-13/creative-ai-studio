# FFmpeg licensing for video and audio previews (research for owner decision D3)

Status: research note, 2026-12-07. Not legal advice and not a decision. Owner decision
D3: check exact licenses, build options, dependencies and redistribution duties before
any integration; prefer configurations compatible with commercial distribution without
license fees; present alternatives when unclear. Nothing is integrated.

## Sources and how they were read

The FFmpeg website (ffmpeg.org) and the patent pool websites (via-la.com,
accessadvance.com) were blocked by this environment's network policy (DNS refused).
The FFmpeg texts were read from FFmpeg's official git repositories instead, which hold
the same documents:

* https://github.com/FFmpeg/FFmpeg (official mirror), commit 2f2d6f2 of 2026-12-07,
  VERSION 9.1.git (latest release tags n8.1.4, n8.2-dev): files `LICENSE.md` and
  `configure` (lists EXTERNAL_LIBRARY_GPL_LIST, EXTERNAL_LIBRARY_NONFREE_LIST,
  EXTERNAL_LIBRARY_VERSION3_LIST, EXTERNAL_LIBRARY_GPLV3_LIST, HWACCEL_LIBRARY_NONFREE_LIST).
* https://github.com/FFmpeg/web (source of ffmpeg.org), commit 65c24d7 of 2026-12-02,
  file `src/legal` = the page https://ffmpeg.org/legal.html (License Compliance
  Checklist, Patent Mini-FAQ).
* Ubuntu 24.04 package ffmpeg 7:6.1.1-3ubuntu5, inspected locally (`ffmpeg -version`,
  `apt-cache show`).
* PyAV wheel av-19.0.2-cp312-abi3-manylinux_2_28_x86_64.whl from
  https://pypi.org/pypi/av/json (files.pythonhosted.org), unpacked and inspected.
* Codec library licenses read from their official repositories (2026-12-07):
  https://github.com/AOMediaCodec/SVT-AV1 (1637835, 2026-12-02: LICENSE.md "BSD 3-Clause
  Clear License", PATENTS.md "Alliance for Open Media Patent License 1.0"),
  https://github.com/videolan/dav1d (c3c3000, 2026-12-07: COPYING, 2-clause BSD).
  libaom's license (BSD-2-Clause with the AOM patent license) was not re-read here.
* Patent pools: only search-engine results could be read (pages blocked):
  https://www.via-la.com/licensing-2/avc-h 264/ (not readable),
  https://www.streamingmedia.com/Articles/News/Online-Video-News/H.264-Streaming-Fees-What-Changed-Whos-Affected-and-What-It-Means-173935.aspx ,
  https://www.tomshardware.com/service-providers/streaming/h264-streaming-license-fees-jump-from-100000-to-4-5-million ,
  https://accessadvance.com/faq/ (not readable),
  https://www.via-la.com/licensing-2/hevc-vvc/hevc-vvc-faq (not readable).
  Statements based on them are marked "(secondary)".

## 1. LGPL and GPL builds: exact configure flags

From `LICENSE.md`:

* "Most files in FFmpeg are under the GNU Lesser General Public License version 2.1 or
  later (LGPL v2.1+)." A default build (no special flag) is **LGPL v2.1+**.
* GPL parts are never used by default: "you have to explicitly pass `--enable-gpl` to
  configure to activate them. In this case, FFmpeg's license changes to GPL v2+." They
  include x86 optimizations (`flac_dsp_gpl.asm`, `idct_mmx.c`, `vf_removegrain.asm`)
  and about 35 filters (e.g. `vf_boxblur`, `vf_cropdetect`, `vf_delogo`, `vf_eq`,
  `vf_hqdn3d`, `vf_perspective`, `vf_stereo3d`, `vf_tinterlace`, `vf_lensfun` GPLv3).
* `--enable-version3` upgrades to (L)GPL v3; it is **required** to combine with
  Apache-2.0 libraries (mbedTLS, RK MPI, OpenCORE, VisualOn, libastcenc) and LGPLv3
  ones (gmp, libaribb24, liblensfun).
* `--enable-nonfree`: for libraries whose licenses are incompatible; "This will cause
  the resulting binary to be unredistributable."

External libraries that **force GPL** (`configure` EXTERNAL_LIBRARY_GPL_LIST, requires
`--enable-gpl`): avisynth, frei0r, libcdio, libdavs2, libdvdnav, libdvdread,
librubberband, libvidstab, **libx264**, **libx265**, libxavs, libxavs2, libxvid.
GPLv3 (`--enable-gpl --enable-version3`): libsmbclient.
**Nonfree** (`--enable-nonfree`, binary not redistributable): decklink, **libfdk_aac**,
libfdk_xhe_aac, libmpeghdec, and the CUDA SDK / nvcc hardware acceleration
(HWACCEL_LIBRARY_NONFREE_LIST: cuda_nvcc, cuda_sdk).

FFmpeg's own **native** decoders (h264, hevc, aac, mp3, vp8, vp9, av1 via the native
decoder or libdav1d, opus, flac...) and native encoders (mjpeg, png, aac...) are LGPL:
an LGPL build can decode the usual iPhone and web formats and write JPEG/PNG/WebP
thumbnails. It cannot encode H.264/H.265 (libx264/libx265 are GPL; the alternatives are
hardware encoders or royalty-free codecs, see section 5).

Distribution-built binaries are often GPL: Ubuntu 24.04's `ffmpeg` 6.1.1 is configured
with `--enable-gpl --enable-libx264 --enable-libx265 --enable-libxvid
--enable-librubberband --enable-libvidstab --enable-frei0r ...` and its libavcodec60
depends on libx264-164 and libx265-199. Using it on our own server is allowed (see 3);
redistributing it means GPL v2+ obligations.

## 2. Linking and redistribution duties (LGPL build)

The official "License Compliance Checklist" (ffmpeg.org/legal.html, read from
FFmpeg/web `src/legal`) for LGPL compliance "when linking against the FFmpeg
libraries" — "not the only way to comply with the license, but ... the easiest":

1. Compile without `--enable-gpl` and without `--enable-nonfree`.
2. Use dynamic linking with the FFmpeg libraries.
3. Distribute the source code of FFmpeg, modified or not, corresponding exactly to the
   distributed binaries; include `git diff > changes.diff` and the configure line in a
   text file; ship it as a tarball or zip; host it on the same web server as the binary.
4. Attribution on every download page ("This software uses code of FFmpeg licensed
   under the LGPLv2.1 and its source can be downloaded here"), in the "about box", and
   in the EULA; no claim of ownership over FFmpeg; **no prohibition of reverse
   engineering** in the EULA (LGPL 2.1 section 6 requires allowing modification and
   reverse engineering for debugging such modifications).
5. Do not rename the libraries to obfuscated names; repeat for every LGPL external
   library compiled in; "Make sure your program is not using any GPL libraries
   (notably libx264)."
6. The page also states: "FFmpeg is not available under any other licensing terms,
   especially not proprietary/commercial ones, not even in exchange for payment."

Static linking of LGPL code into a closed program is possible only if the user can
relink it with a modified FFmpeg (object files or equivalent must be provided); this is
why the checklist recommends dynamic linking. On iOS (App Store), dynamic replacement by
the user is not possible in practice, which is a known difficulty for LGPL libraries in
App Store apps: this is one reason to avoid shipping FFmpeg inside the iOS app.

Running the `ffmpeg` command-line program as a separate process (subprocess) is not
"linking": our code stays independent; the FFmpeg binary we ship (if we ship it) still
carries the duties above.

## 3. Server-side use versus distribution

* (L)GPL v2.1/v2 obligations are triggered by **distribution** (copying or conveying
  binaries to others). Running FFmpeg on **our own servers** to make previews, without
  giving the binary to anyone, triggers no source-offer duty, even for a GPL build.
* It becomes distribution if we give the binary to others: a Docker image published to
  customers or self-hosters, an on-premise package, a desktop or mobile app bundle.
  Then the checklist above (LGPL) or full GPL source obligations (GPL build) apply.
* FFmpeg is LGPL/GPL, not AGPL: network use alone creates no obligation.
* `--enable-nonfree` builds must never leave the machine they were built on.

## 4. Codec patents (H.264/AVC, H.265/HEVC, AAC)

Copyright licenses (LGPL/GPL) do not grant patent licenses for the codecs. The
official Patent Mini-FAQ (FFmpeg/web `src/legal`) says the FFmpeg developers "do not
know" whether FFmpeg uses patented algorithms, that the safety of using them "depends
on where you live", and for commercial products: "You might have a problem here ...
once you start trying to make money from patented technologies, the owners of the
patents will come after their licensing fees. Notably, MPEG LA is vigilant and diligent
about collecting for MPEG-related technologies."

* **H.264/AVC**: pool formerly run by MPEG LA, now Via Licensing Alliance (Via LA).
  (secondary) In 2010 MPEG LA declared no royalties for internet video delivered free
  to end users; for new licenses from 2026 Via LA introduced tiered streaming fees (from
  USD 100,000 up to USD 4.5 million per year) according to trade press. The Via LA page
  itself could not be read; whether free-to-user video stays royalty-free for new
  licensees is **unclear**.
* **H.265/HEVC**: several pools (Access Advance's HEVC Advance; the former Via LA
  HEVC/VVC program, acquired by Access Advance in December 2025 according to search
  results) plus independent licensors. (secondary) HEVC Advance removed content
  distribution royalties for non-physical distribution in 2018. Royalties target
  encoder and decoder products (devices and software sold); a server decoding user
  uploads is "use" of a decoder, whose exposure is jurisdiction-dependent and unclear.
* **AAC**: licensed by Via LA (AAC program); the status of the remaining AAC patents
  could not be checked (page blocked): treat as **unclear**.
* Royalty-free by design: **AV1** (Alliance for Open Media patent license), **VP8/VP9**
  (Google patent grant), **Opus** (IETF, royalty-free grants), Vorbis, FLAC; JPEG,
  PNG, WebP for images. (The AOMedia license page https://aomedia.org/license/ could not
  be read here; this is the generally documented position.)

On Apple platforms the operating system's decoders (AVFoundation, VideoToolbox) are
licensed by Apple as part of the device: an iOS app that uses them does not ship its own
H.264/HEVC/AAC implementation.

## 5. Alternatives

1. **Client-side previews (no server codec at all)**: the iOS app extracts a poster
   frame with AVAssetImageGenerator ("An object that generates images from a video
   asset", developer.apple.com/documentation/avfoundation/avassetimagegenerator, read
   2026-12-07) and the web app with a `<video>` element drawn into a canvas (browser
   decoders); the client uploads a JPEG/WebP thumbnail next to the original. Server
   processing stays Pillow-only. Needs an API addition (see native-api-contracts.md).
   Limit: a malicious client can upload a misleading thumbnail (acceptable: it only
   affects that user's own library).
2. **LGPL FFmpeg build on the server, decode-only, no distribution**: configure
   without `--enable-gpl`/`--enable-nonfree`, with `--disable-everything` and only the
   needed demuxers/decoders/parsers (mov, mp4, matroska, webm; h264, hevc, vp9, av1 via
   libdav1d (BSD-2), aac, opus) and the mjpeg/png/webp encoders, run as a subprocess
   with time and memory limits. No source-offer duty while it stays on our servers;
   the LGPL checklist applies the day the image is distributed. Patent exposure for
   decoding H.264/HEVC/AAC remains (section 4).
3. **Royalty-free-only server pipeline**: same LGPL build restricted to AV1, VP8/VP9,
   Opus, Vorbis, FLAC decoders. Patent-safe by design, but iPhone videos (HEVC or
   H.264, AAC audio) would get no server preview: combine with option 1.
4. **PyAV** (Python bindings, BSD-3-Clause source): its PyPI wheels bundle FFmpeg.
   Inspected av-19.0.2 manylinux x86_64 wheel: `av.libs/` contains libavcodec 63.1.102,
   libavformat, libavfilter, **libx264** (.so.165), **libx265** (.so.217), libSvtAv1Enc,
   libdav1d, libvpx, libopus, libvmaf, libvpl, libgnutls, libgmp... The embedded
   configure line has `--enable-version3 --enable-libx264 --enable-libx265 --enable-nvenc
   ...` while libavcodec reports "LGPL version 3 or later". Because GPL-2.0 libraries
   (x264, x265) are bundled, the wheel as a whole should be treated as **GPL**; it is
   fine to run on our servers, not to redistribute inside a proprietary product.
   It would also be a new Python dependency (coordinator approval). The subprocess route
   (option 2) gives more control over the exact build.
5. **Hardware/OS encoders** (VideoToolbox on Apple devices) for any future export in
   H.264/HEVC: done on the user's device with Apple's licensed codecs.

## Recommendation (thumbnails and previews on the server)

1. Phase 1: **option 1** (client-generated video thumbnails on iOS and web), server stays
   on Pillow (already a dependency) for images. Zero licensing or patent cost.
2. When server-side video processing is needed (duration_ms, previews for files without
   a client thumbnail, proxies): **option 2**, a self-built LGPL v2.1+ FFmpeg, decode-only,
   minimal component list, run as a sandboxed subprocess, never distributed; record the
   exact configure line in the repository; do not use the distribution `ffmpeg` package
   (GPL build with x264/x265) if images are ever shipped to third parties.
3. Never enable `--enable-nonfree`, libfdk_aac, libx264 or libx265 in anything that may be
   distributed; for encoding prefer AV1 (SVT-AV1: BSD 3-Clause Clear plus the AOM Patent
   License 1.0, read in its repository) or VP9 and Opus.
4. Before a commercial launch that processes H.264/HEVC/AAC on the server, have the
   patent question reviewed by counsel (unclear point: whether server-side decoding for
   thumbnails needs a pool license in the target markets).
