from huggingface_hub import snapshot_download
from core import MODEL, MODEL_PATH

snapshot_download(
    MODEL,
    revision="614241f622f53c4eeff9890bdc4f31cfecc418b3",
    local_dir=MODEL_PATH,
    allow_patterns=["config.json", "model.safetensors", "tokenizer.json",
                    "tokenizer_config.json", "sentencepiece.bpe.model", "special_tokens_map.json"],
)
