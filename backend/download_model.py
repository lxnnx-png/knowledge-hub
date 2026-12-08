from huggingface_hub import snapshot_download
import argparse

from core import MODEL, MODEL_PATH, RERANKER_PATH

parser = argparse.ArgumentParser()
parser.add_argument("--reranker", action="store_true")
args = parser.parse_args()
model = "cross-encoder/mmarco-mMiniLMv2-L12-H384-v1" if args.reranker else MODEL

snapshot_download(
    model,
    revision="1427fd652930e4ba29e8149678df786c240d8825" if args.reranker else "614241f622f53c4eeff9890bdc4f31cfecc418b3",
    local_dir=RERANKER_PATH if args.reranker else MODEL_PATH,
    allow_patterns=["config.json", "model.safetensors", "tokenizer.json",
                    "tokenizer_config.json", "sentencepiece.bpe.model", "special_tokens_map.json"],
)
