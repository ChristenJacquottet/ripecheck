# Where to train: free and cheap GPUs (researched 2026-11-04)

The RipeCheck models are small: MobileNetV3/EfficientNet-B0 at 224 px on about 10k images.
They fit easily in 16 GB of VRAM, so free T4/P100-class GPUs are enough. The bottleneck on
free notebooks is usually the 2–4 CPU cores doing JPEG decoding and augmentation; the image
cache (`ml/runs/_cache`) helps after the first epoch.

Free-tier quotas change often, and most providers don't publish exact numbers. Treat the
figures below as reported, check your own account, and read each platform's terms. A
CC BY 4.0 dataset is fine to process on these services. Never upload your own field photos
to a service you haven't vetted.

| Option | What you get (as reported) | Fit for RipeCheck |
| --- | --- | --- |
| **Your Windows PC with an NVIDIA GPU** | Your hardware, no quotas | Best. `scripts\setup-windows.ps1`, then "Train RipeCheck." |
| **Kaggle Notebooks** | ~30 GPU h/week (T4 or P100), sessions ~9–12 h. Quota is not in Kaggle's docs and floats.[^kaggle] | Good: `notebooks/train_kaggle.ipynb`. Fits hass-v1 in one or two sessions (estimate). |
| **Google Colab (free)** | Usually a T4 when available, ≤12 h sessions, idle timeouts, limits unpublished.[^colab] | OK for `hass-v1-quick` or a single config. Sessions can drop: the orchestrator resumes. |
| **Lightning AI** | Free credits reported as ~15/month (≈80 interruptible GPU h). One source says it changed to a one-time grant in Sept 2026; unconfirmed. Paid T4 listed at ~$0.19/h.[^lightning] | Check current terms before relying on it. |
| **SageMaker Studio Lab** | Reported closed to **new** sign-ups (AWS docs quoted Sept 2026); existing users ~4 GPU h/day.[^studiolab] | Only if you already have an account. |
| **Hugging Face ZeroGPU** | GPU time for Spaces apps, not general training jobs. | Not suitable for this training loop. |
| **Pay-per-use (RunPod, Vast.ai, …)** | RTX 4090 reported at ~$0.27–0.36/h (marketplace or interruptible) to ~$0.69–0.89/h (secure cloud); prices move weekly.[^rent] | A full hass-v1 run estimated at a few dollars. Needs your approval (paid). |

## Notebook flow (Kaggle or Colab)

1. Open `notebooks/train_kaggle.ipynb` or `train_colab.ipynb` from the repo. On Kaggle,
   turn on "Internet" and a GPU accelerator in the notebook settings.
2. Run the cells. They:
   1. clone the repo and install uv;
   2. run `uv sync --extra cu132`; if the platform's driver is older, change it to `cu126`;
   3. fetch the dataset (licence acceptance is your action in the cell);
   4. run the plan, which skips browser evaluation if Chromium isn't available;
   5. zip `ml/runs/<plan>/`.
3. Download the zip and unpack it to `ml/runs/<plan>/` on your PC. With the same dataset
   imported locally, run `uv run ripecheck-ml run --plan configs/plans/<plan>.toml --redo browser`.
   That adds the browser evaluation and parity without a new test look: `--redo` never
   re-runs `predict` unless you name it.

[^kaggle]: Commonly reported ~30 h/week, resets Saturday 00:00 UTC; Kaggle doesn't publish it. [gpuperhour.com/blog/free-cloud-gpus-and-credits](https://gpuperhour.com/blog/free-cloud-gpus-and-credits), [gmicloud.ai free GPU options](https://www.gmicloud.ai/en/blog/best-free-gpu-cloud-options-for-ai-startups-and-researchers), [awesome-free-compute-2026](https://amitpandeytiktok.github.io/awesome-free-compute-2026/compute.html).
[^colab]: Google does not publish free-tier limits; secondary sources report a T4 and ≤12 h sessions. [hivenet Colab guide](https://www.hivenet.com/post/google-colaboratory-gpu-complete-guide-to-free-cloud-gpu-access-and-limitations), [gpuperhour Colab alternatives](https://gpuperhour.com/blog/google-colab-alternatives), [agentdeals Colab free tier](https://agentdeals.dev/vendor/google-colab).
[^lightning]: [costbench Lightning AI free plan](https://costbench.com/software/ai-ml-platforms/lightning-ai/free-plan/), [usagepricing Sept 2026 reprice](https://www.usagepricing.com/blueprint/activity/lightning-ai-2026-09-21-gpu-rate-card-reprice), [gpuperhour](https://gpuperhour.com/blog/free-cloud-gpus-and-credits) (could not confirm the monthly amount).
[^studiolab]: [gpuperhour](https://gpuperhour.com/blog/free-cloud-gpus-and-credits) quoting AWS docs; older guides such as [aimultiple](https://aimultiple.com/free-cloud-gpu) still list 4 h/day. The official page is [aws.amazon.com/sagemaker/studio-lab](https://aws.amazon.com/de/sagemaker/studio-lab/).
[^rent]: [DEV: RunPod vs Vast.ai vs Lambda (May 2026)](https://dev.to/jovan_chan_9500711396d4e6/cloud-gpu-pricing-compared-runpod-vs-vastai-vs-lambda-labs-2026-35bn), [stork.ai RunPod alternatives (Oct 2026)](https://www.stork.ai/blog/runpod-alternatives-gpu-cloud-2026), [promptquorum cloud GPU cost](https://www.promptquorum.com/zh/prompt-bites/cloud-gpu-cost-per-hour).
