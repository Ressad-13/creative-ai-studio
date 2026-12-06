CREATIVE AI STUDIO — AI MODEL REGISTRY

1. OBJECTIVE

Create a centralized AI Model Registry for Creative AI Studio.

Status (2026-12-06): this document is a specification. No model is integrated, downloaded or executed in the codebase today; every AI feature of FEATURES.md is NOT_STARTED. The registry serves both applications: the web application, the native iOS application and the shared backend (DEC-014), with several models and local or cloud execution (DEC-016, sections 15 to 18).

The registry must manage all AI models used for image editing, video processing, image generation, video generation, audio processing and computer vision.

The system must prioritize:

* Free and open-source models.
* Local model execution.
* No mandatory paid API.
* GPU acceleration when available.
* CPU fallback when possible.
* Model replacement without changing application architecture.
* Commercial licensing verification.
* Automatic hardware compatibility checks.

2. MODEL CATEGORIES

Organize models into the following categories.

A. IMAGE GENERATION

Capabilities:

* Text-to-image.
* Image-to-image.
* Style transfer.
* Reference-based generation.
* Composition control.
* Image variations.

Candidate model families:

* Stable Diffusion.
* Stable Diffusion XL.
* FLUX model family.
* Qwen Image family.

B. IMAGE EDITING

Capabilities:

* Inpainting.
* Outpainting.
* Object replacement.
* Background replacement.
* Image transformation.
* Instruction-based editing.

Candidate model families:

* FLUX Kontext.
* Qwen Image Edit.
* Supported ComfyUI editing workflows.

C. IMAGE RESTORATION

Capabilities:

* Image upscaling.
* Noise reduction.
* Detail restoration.
* Face restoration.
* Image enhancement.

Candidate models:

* Real-ESRGAN.
* GFPGAN.
* SwinIR.
* SUPIR.

D. COMPUTER VISION

Capabilities:

* Object detection.
* Face detection.
* Image segmentation.
* Background removal.
* Depth estimation.
* Subject detection.
* Image analysis.

Candidate models:

* SAM 2.
* Compatible SAM model versions.
* YOLO model families.
* Depth estimation models.
* BiRefNet.

E. VIDEO PROCESSING

Capabilities:

* Video enhancement.
* Video restoration.
* Frame interpolation.
* Motion analysis.
* Object tracking.
* Video segmentation.
* Background removal.

Candidate models:

* Real-ESRGAN video workflows.
* RIFE.
* SAM 2 video workflows.
* Compatible optical-flow models.
* Video restoration models.

F. VIDEO GENERATION

Capabilities:

* Text-to-video.
* Image-to-video.
* Video extension.
* Motion generation.
* First-frame and last-frame conditioning.

Candidate model families:

* Wan.
* LTX-Video.
* HunyuanVideo.
* CogVideoX.
* Other compatible open-weight video models.

G. AUDIO PROCESSING

Capabilities:

* Speech recognition.
* Audio transcription.
* Voice enhancement.
* Noise reduction.
* Source separation.
* Music analysis.
* Beat detection.
* BPM detection.

Candidate models:

* Whisper.
* Demucs.
* UVR-compatible models.
* Silero VAD.
* Audio classification models.

H. LANGUAGE AND AI ASSISTANCE

Capabilities:

* Natural language understanding.
* Creative instruction interpretation.
* Workflow planning.
* Tool orchestration.
* Image and video analysis.
* Creative recommendations.

Candidate model families:

* Qwen.
* Gemma.
* Other compatible locally executable language models.

3. MODEL EXECUTION ENGINES

Support multiple execution environments.

Browser execution

* Transformers.js.
* ONNX Runtime Web.
* WebGPU.
* WebAssembly.

iOS on-device execution (added 2026-12-06, DEC-016)

* Core ML.
* Vision.
* Core Image.
* Metal.

Backend execution

* PyTorch.
* ONNX Runtime.
* OpenCV.
* FFmpeg.
* Python processing workers.

Generative AI execution

* ComfyUI.
* Local diffusion models.
* Local video generation models.
* Optional external model providers.

Each model must be associated with its compatible execution engine.

4. MODEL REGISTRY DATABASE

Every registered model must contain:

* Unique model ID.
* Model name.
* Model version.
* Model category.
* Model provider.
* Official repository URL.
* Official download URL.
* Model description.
* Supported tasks.
* Supported input formats.
* Supported output formats.
* Required dependencies.
* Minimum RAM requirements.
* Recommended RAM requirements.
* VRAM requirements.
* CPU compatibility.
* GPU compatibility.
* Browser compatibility.
* Model file size.
* Model license.
* Commercial usage permission.
* Attribution requirements.
* Installation instructions.
* Verification status.

Never assume that a model is commercially usable because its source code is open source.

5. MODEL LICENSING SYSTEM

Implement a license verification system.

Possible license classifications:

* MIT.
* Apache 2.0.
* BSD.
* GPL.
* CreativeML Open RAIL.
* Custom model licenses.
* Research-only licenses.
* Non-commercial licenses.
* Unknown or unverified licenses.

Each model must have a licensing status:

* VERIFIED_COMMERCIAL.
* VERIFIED_NON_COMMERCIAL.
* RESEARCH_ONLY.
* REQUIRES_REVIEW.
* LICENSE_UNKNOWN.

Do not enable commercial deployment of models marked non-commercial, research-only or unknown.

Check the software license and the model weights license separately.

Maintain a licensing inventory with source URLs, verification dates and any usage restrictions.

6. MODEL MANAGER

Create a dedicated interface to manage models.

Features:

* Browse available models.
* Search models.
* Filter by category.
* Filter by license.
* Filter by hardware compatibility.
* Download models.
* Pause downloads.
* Resume downloads.
* Install models.
* Update models.
* Remove models.
* Enable and disable models.
* Inspect model details.
* Display model size.
* Display storage consumption.
* Display hardware requirements.
* Display execution status.

Never download large models without explicit user confirmation.

7. AUTOMATIC HARDWARE DETECTION

Implement a hardware capability detection service.

Detect where supported:

* CPU architecture.
* Available system memory.
* GPU capabilities.
* WebGPU support.
* WebAssembly support.
* Browser compatibility.
* Available processing backends.

The application must classify execution capability:

* Basic.
* Standard.
* Advanced.
* High-performance.

Use these classifications to recommend compatible models.

Do not promise hardware detection information that browsers do not expose reliably.

8. INTELLIGENT MODEL SELECTION

Implement an AI Model Selector.

When a user requests an operation:

1. Identify the requested task.
2. Identify the required model category.
3. Inspect available models.
4. Check installed models.
5. Check hardware compatibility.
6. Check model licensing.
7. Compare quality and resource requirements.
8. Select the most appropriate compatible model.
9. Explain the selection.
10. Request confirmation if downloading or using paid resources.

The selector must support manual model selection.

Never silently substitute an incompatible or non-commercial model.

9. MODEL PERFORMANCE BENCHMARKING

Create a benchmarking system.

Measure:

* Model loading time.
* Processing time.
* Peak memory usage.
* GPU utilization where available.
* Output resolution.
* Processing success rate.
* Processing quality.

Store benchmark results by hardware configuration.

Allow comparison between compatible models.

10. MODEL ADAPTER ARCHITECTURE

Every model integration must use a standardized adapter.

Required operations:

* initialize()
* validate()
* load()
* unload()
* execute()
* cancel()
* getStatus()
* getCapabilities()
* getRequirements()
* getLicense()

All operations must use validated input and output schemas.

Models must remain independent of the frontend.

11. FALLBACK SYSTEM

If a model is unavailable:

1. Detect the failure.
2. Identify alternative compatible models.
3. Check licensing.
4. Compare hardware requirements.
5. Present alternatives.
6. Request user confirmation when necessary.

Never report a successful result after a failed model execution.

12. OFFLINE MODE

Support offline operation whenever technically possible.

The application should allow users to:

* Open existing projects.
* Use installed local models.
* Perform supported image adjustments.
* Perform supported video processing.
* Export locally processed media.
* Access downloaded presets.

Clearly identify features requiring an internet connection.

13. DEVELOPMENT PRIORITIES

Implement model support in this order:

Priority 1

* ONNX Runtime.
* Transformers.js.
* OpenCV.
* Whisper.
* Real-ESRGAN.
* Basic segmentation.

Priority 2

* GFPGAN.
* SAM 2.
* RIFE.
* Demucs.
* Advanced image restoration.

Priority 3

* ComfyUI integration.
* Image generation.
* Inpainting.
* Outpainting.
* Advanced image editing.

Priority 4

* Video generation.
* Advanced video restoration.
* Advanced multimodal models.

These priorities are implementation targets, not guarantees that every model will run in a browser.

14. FINAL REQUIREMENTS

The AI Model Registry must be modular, extensible and independent of specific AI providers.

It must prioritize local execution, minimize recurring costs, enforce licensing restrictions and provide genuine AI processing.

No model may be marked operational until it has been downloaded or accessed, loaded, executed and tested successfully.

15. EXECUTION ENVIRONMENTS AND ROUTING (DEC-016)

Every AI task runs in one of four environments, selected by the backend model router (ARCHITECTURE.md, section 2.8):

Environment	Candidate uses	Notes
iPhone	Subject and background segmentation for previews, speech-to-text of short clips, light enhancement	Core ML conversions per model; models must fit the device memory; the license must allow distribution inside an app
Browser	Same light tasks in the web application	ONNX Runtime Web or Transformers.js; WebGPU when available, CPU or WebAssembly fallback
Backend GPU workers	Generation, full-resolution restoration and upscaling, video processing, long transcriptions	Self-hosted open models; GPU capacity sized from measured usage
External providers	Tasks that no self-hosted model covers at the required quality	Server-side adapters only; keys on the backend; user consent before media is sent; cost shown before execution

Routing rules

1. Keep only the models whose capability matches the task.
2. Remove the models whose license does not allow the use on that environment (section 16, DEC-018).
3. Apply the user's privacy setting (for example, local only).
4. Prefer the device or the browser when the quality is sufficient and the hardware allows it; then backend GPU workers; then external providers.
5. Show the cost or credit estimate and ask for confirmation before paid processing.
6. Record the real result and the usage (model, environment, duration, cost).

16. LICENSE INVENTORY (VERIFICATION OF 2026-12-06)

Method: model cards, license files and official pages, consulted on 2026-12-06. Pages on github.com were read directly. Pages on huggingface.co, bfl.ai and ffmpeg.org could not be opened from the documentation environment (network restriction); their content was read through a web search restricted to these official domains. Every entry must be checked again by reading the license file itself before the model is enabled. This inventory is not legal advice.

Model or component	License found	Commercial use	Source	Verification status
Real-ESRGAN (code)	BSD 3-Clause	Permitted by the license terms; weights to check separately	https://github.com/xinntao/Real-ESRGAN/blob/master/LICENSE	Read directly; weights NOT VERIFIED
Demucs (code)	MIT	Permitted by the license terms; weights to check separately; repository archived (read-only) since 2025-01-01	https://github.com/facebookresearch/demucs/blob/main/LICENSE	Read directly; weights NOT VERIFIED
LaMa (inpainting, code)	Apache 2.0	Permitted by the license terms; weights to check separately	https://github.com/advimman/lama/blob/main/LICENSE	Read directly; weights NOT VERIFIED
FLUX.1 [schnell]	Apache 2.0	Model card states personal, scientific and commercial use	https://huggingface.co/black-forest-labs/FLUX.1-schnell	Via search on the official domain; to re-read
FLUX.1 [dev] and variants (Fill, Canny, Depth, Redux, Kontext)	FLUX.1 [dev] Non-Commercial License	Model: non-commercial only without a separate license; outputs usable commercially per the license text	https://huggingface.co/black-forest-labs/FLUX.1-dev/blob/main/LICENSE.md	Via search on the official domain; excluded from production (DEC-018)
Stable Diffusion XL base 1.0	CreativeML Open RAIL++-M	Use-based restrictions; commercial terms to confirm	https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/blob/main/LICENSE.md	Via search; to re-read
Wan2.1 (video generation)	Apache 2.0	Permitted by the license terms; user responsible for lawful use per the model card	https://github.com/Wan-Video/Wan2.1/blob/main/LICENSE.txt	Via search; to re-read
Whisper (OpenAI)	MIT (code and weights, per the official repository)	Permitted by the license terms	https://github.com/openai/whisper	Via search; the Hugging Face card label must be re-checked
FFmpeg	LGPL 2.1 or later; GPL 2 or later when optional GPL parts are enabled (for example libx264 with --enable-gpl)	Depends on the build configuration (DEC-018)	https://www.ffmpeg.org/legal.html	Via search on the official domain; to re-read
SAM 2	NOT VERIFIED	Unknown	https://huggingface.co/facebook/sam2-hiera-large	LICENSE_UNKNOWN
RMBG-2.0 (background removal)	NOT VERIFIED	Unknown	https://huggingface.co/briaai/RMBG-2.0	LICENSE_UNKNOWN
LTX-Video	NOT VERIFIED	Unknown	https://huggingface.co/Lightricks/LTX-Video	LICENSE_UNKNOWN

Other candidate families listed in section 2 (Qwen Image, GFPGAN, SwinIR, SUPIR, YOLO, BiRefNet, RIFE, HunyuanVideo, CogVideoX, Silero VAD, UVR models) have not been verified and stay LICENSE_UNKNOWN.

17. COST MODEL AND CONTROLS

No cost figure is assumed in this document: costs must be measured.

Cost driver	Depends on	Control
On-device and browser inference	Free for us; uses the user's battery and memory	Hardware detection; fallback to the backend
Backend GPU inference	GPU seconds per task × price of the GPU capacity	Queues, batching, model choice per quality level, quotas and credits
External providers	Price per call, per image, per second of video or per token, as published by each provider	Cost estimate and confirmation before execution; per-user quotas; provider choice in the router
Storage and transfer of model weights	Size of the weights × storage and egress prices	Download on demand; cache; version cleanup

Measurements to obtain in stage 6A, per model and environment: duration, memory, GPU seconds, quality score, and cost per task. They feed the economic model (DEC-017, PRODUCT_REQUIREMENTS.md, sections 10 and 11).

18. SAFETY AND SECURITY OF AI FEATURES

* Moderation of prompts and generated content, with reporting and blocking of abusive users, before generation features are public (App Review Guideline 1.2 covers AI content creation apps).
* Provenance metadata on AI-generated media.
* Identity Lock (FEATURES.md, PHO section 3.8): protected areas are never altered silently.
* No media is sent to an external provider without consent; disclosure of personal data shared with third-party AI is required for the iOS application (App Review Guideline 5.1.2(i)).
* Provider keys stay on the backend; clients never call a paid provider directly.
