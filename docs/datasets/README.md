# Datasets

The registry is in [`ml/datasets/*.toml`](../../ml/datasets/). It records each dataset's
source, licence, citation, attribution, integrity hashes, label mapping and an
**owner check**: what the owner must confirm before using it. Data goes to
`ml/data/external/<name>/` (git-ignored, never committed).

| Name | Role | Licence | Status | Page |
| --- | --- | --- | --- | --- |
| `hass-mendeley` | train / val / studio test | CC BY 4.0 | importer built; downloaded and verified 2026-11-04 | [hass-mendeley.md](hass-mendeley.md) |
| `field-phone` | phone test (decides release) | owner | importer built; no captures yet | [DATA_PROTOCOL.md](../DATA_PROTOCOL.md#field-captures-with-the-app) |
| `roboflow-avocado-ripe-level` | external test only | CC BY 4.0 | manual-zip importer built; not downloaded (needs a Roboflow export) | registry comments |
| `strawberry-avocado-mendeley` | not used | CC BY 4.0 | documented only: 1,333 originals vs 13,297 augmented; deposit is a code dump | registry comments |

```bash
cd ml
uv run ripecheck-ml datasets list
uv run ripecheck-ml datasets fetch hass-mendeley --accept-license
uv run ripecheck-ml datasets import hass-mendeley
```

Not considered: scraped images, images without a licence, and photos labelled by eye as ground
truth (see [DATA_PROTOCOL.md](../DATA_PROTOCOL.md)).
