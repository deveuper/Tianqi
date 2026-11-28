import type { ImageGenProviderConfig } from "../../shared/imageGenConfig";

export type ComfyUiWorkflowResult = { ok: true; workflow: Record<string, unknown>; referenceNodeIds: string[] } | { ok: false; detail: string };

/** Apply the composer prompt, checkpoint, size, and optional new seed to an API-format graph. */
export function buildComfyUiWorkflow(provider: ImageGenProviderConfig, input: { prompt: string; model: string; size?: string; referenceImageNames?: string[] }): ComfyUiWorkflowResult {
	let workflow: unknown;
	try {
		workflow = JSON.parse(provider.comfyuiWorkflow ?? "");
	} catch {
		return { ok: false, detail: "Workflow JSON is invalid" };
	}
	if (!isRecord(workflow) || Object.keys(workflow).length === 0) return { ok: false, detail: "Workflow must be a non-empty API-format node map" };

	const promptNodeId = provider.comfyuiPromptNodeId?.trim() || "6";
	const promptNode = workflow[promptNodeId];
	if (!isRecord(promptNode) || !isRecord(promptNode.inputs) || typeof promptNode.inputs[provider.comfyuiPromptInput || "text"] !== "string") {
		return { ok: false, detail: `Prompt node ${promptNodeId} does not contain a text input` };
	}
	promptNode.inputs[provider.comfyuiPromptInput || "text"] = input.prompt;

	const modelNodeId = provider.comfyuiModelNodeId?.trim();
	if (modelNodeId) {
		const modelNode = workflow[modelNodeId];
		const modelInput = provider.comfyuiModelInput || "ckpt_name";
		if (!isRecord(modelNode) || !isRecord(modelNode.inputs) || !(modelInput in modelNode.inputs)) {
			return { ok: false, detail: `Model node ${modelNodeId} does not contain input ${modelInput}` };
		}
		modelNode.inputs[modelInput] = input.model;
	}

	const referenceImageNames = input.referenceImageNames ?? [];
	let referenceNodeIds: string[] = [];
	if (referenceImageNames.length > 0) {
		let imageNodes = Object.entries(workflow).filter(([, node]) => isRecord(node) && node.class_type === "LoadImage" && isRecord(node.inputs) && typeof node.inputs.image === "string");
		// Upgrade the stock text-to-image graph in memory, so older saved configs get img2img without migration.
		if (imageNodes.length === 0 && isStockCheckpointWorkflow(workflow)) {
			const sampler = Object.entries(workflow).find(([, node]) => isRecord(node) && node.class_type === "KSampler" && isRecord(node.inputs));
			const checkpoint = Object.entries(workflow).find(([, node]) => isRecord(node) && node.class_type === "CheckpointLoaderSimple");
			if (sampler && checkpoint && isRecord(sampler[1]) && isRecord(sampler[1].inputs)) {
				const imageId = nextNodeId(workflow);
				const encodeId = nextNodeId(workflow, Number(imageId) + 1);
				const decode = Object.values(workflow).find((node) => isRecord(node) && node.class_type === "VAEDecode" && isRecord(node.inputs) && isConnection(node.inputs.vae));
				workflow[imageId] = { class_type: "LoadImage", inputs: { image: "", upload: "image" } };
				workflow[encodeId] = {
					class_type: "VAEEncode",
					inputs: { pixels: [imageId, 0], vae: isRecord(decode) && isRecord(decode.inputs) ? decode.inputs.vae : [checkpoint[0], 2] },
				};
				sampler[1].inputs.latent_image = [encodeId, 0];
				imageNodes = [[imageId, workflow[imageId]]];
			}
		}
		if (referenceImageNames.length > imageNodes.length) {
			return { ok: false, detail: `Workflow has ${imageNodes.length} LoadImage node(s) for ${referenceImageNames.length} reference image(s)` };
		}
		referenceNodeIds = imageNodes.slice(0, referenceImageNames.length).map(([id]) => id);
		for (let index = 0; index < referenceImageNames.length; index += 1) {
			const [nodeId, node] = imageNodes[index];
			if (!isRecord(node) || !isRecord(node.inputs) || !hasImageConsumer(workflow, nodeId)) {
				return { ok: false, detail: `LoadImage node ${nodeId} is not connected to the workflow` };
			}
			node.inputs.image = referenceImageNames[index];
		}
		// Standard img2img graphs encode the uploaded pixels, but often still point KSampler at EmptyLatentImage.
		const imageNodeIds = new Set(imageNodes.slice(0, referenceImageNames.length).map(([id]) => id));
		const encode = Object.entries(workflow).find(([, node]) => isRecord(node) && node.class_type === "VAEEncode" && isRecord(node.inputs) && imageNodeIds.has(connectionNodeId(node.inputs.pixels) ?? ""));
		if (encode) {
			const sampler = Object.values(workflow).find((node) => isRecord(node) && (node.class_type === "KSampler" || node.class_type === "KSamplerAdvanced") && isRecord(node.inputs) && isConnection(node.inputs.latent_image));
			if (isRecord(sampler) && isRecord(sampler.inputs)) sampler.inputs.latent_image = [Object.entries(workflow).find(([, node]) => node === encode[1])?.[0] ?? "", 0];
		}
	}

	const dimensions = parseSize(input.size);
	for (const node of Object.values(workflow)) {
		if (!isRecord(node) || !isRecord(node.inputs)) continue;
		if (dimensions && node.class_type === "EmptyLatentImage") {
			node.inputs.width = dimensions.width;
			node.inputs.height = dimensions.height;
		}
		if (provider.comfyuiRandomizeSeed !== false && (node.class_type === "KSampler" || node.class_type === "KSamplerAdvanced") && "seed" in node.inputs) {
			// Seed is generation input, not an auth value; use a full non-negative uint32.
			node.inputs.seed = Math.floor(Math.random() * 0x1_0000_0000);
		}
	}
	return { ok: true, workflow, referenceNodeIds };
}

function isStockCheckpointWorkflow(workflow: Record<string, unknown>): boolean {
	const classes = Object.values(workflow)
		.filter(isRecord)
		.map((node) => node.class_type);
	return classes.includes("KSampler") && classes.includes("CheckpointLoaderSimple") && classes.includes("EmptyLatentImage") && classes.includes("VAEDecode");
}

function nextNodeId(workflow: Record<string, unknown>, start = 1): string {
	let id = Math.max(1, start);
	while (String(id) in workflow) id += 1;
	return String(id);
}

function hasImageConsumer(workflow: Record<string, unknown>, nodeId: string): boolean {
	return Object.values(workflow).some((node) => isRecord(node) && isRecord(node.inputs) && Object.values(node.inputs).some((value) => connectionNodeId(value) === nodeId));
}

function connectionNodeId(value: unknown): string | undefined {
	return Array.isArray(value) && value.length >= 2 && typeof value[0] === "string" && typeof value[1] === "number" ? value[0] : undefined;
}

function isConnection(value: unknown): boolean {
	return connectionNodeId(value) !== undefined;
}

function parseSize(value?: string): { width: number; height: number } | undefined {
	const match = value?.trim().match(/^(\d{2,5})x(\d{2,5})$/i);
	if (!match) return undefined;
	const width = Number(match[1]);
	const height = Number(match[2]);
	if (width < 64 || height < 64 || width > 8192 || height > 8192) return undefined;
	return { width, height };
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}
