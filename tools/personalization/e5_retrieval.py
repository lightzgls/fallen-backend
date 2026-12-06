from pathlib import Path


MODEL_ID = "intfloat/multilingual-e5-base"
MODEL_REVISION = "d13f1b27baf31030b7fd040960d60d909913633f"
BATCH_SIZE = 16


class E5Encoder:
    def __init__(self, model_path: Path | None = None, device: str = "cpu"):
        import torch
        from transformers import AutoModel, AutoTokenizer

        torch.set_num_threads(min(4, torch.get_num_threads()))
        if device == "auto":
            device = "cuda" if torch.cuda.is_available() else "cpu"
        self.torch = torch
        self.device = device
        model = str(model_path) if model_path else MODEL_ID
        options = {"local_files_only": True} if model_path else {"revision": MODEL_REVISION}
        self.tokenizer = AutoTokenizer.from_pretrained(model, **options)
        self.encoder = AutoModel.from_pretrained(model, use_safetensors=True, **options)
        self.encoder.eval().to(self.device)
        self.dimension = self.encoder.config.hidden_size

    def encode_batch(self, texts: list[str], prefix: str):
        inputs = self.tokenizer(
            [f"{prefix}: {text}" for text in texts],
            padding=True,
            truncation=True,
            max_length=512,
            return_tensors="pt",
        ).to(self.device)
        with self.torch.inference_mode():
            outputs = self.encoder(**inputs).last_hidden_state
            mask = inputs["attention_mask"].unsqueeze(-1)
            pooled = (outputs * mask).sum(dim=1) / mask.sum(dim=1)
            return self.torch.nn.functional.normalize(pooled.float(), dim=1).cpu().contiguous().numpy()
