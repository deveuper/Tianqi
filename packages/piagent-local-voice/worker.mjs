import { createRequire } from "node:module";

// Loaded only in the standalone Node child, never in Electron's native runtime.
const require = createRequire(import.meta.url);
let raw = "";
for await (const chunk of process.stdin) {
	raw += chunk.toString("utf8");
	if (raw.length > 36 * 1024 * 1024) throw new Error("Audio request too large");
}
function transcribe(input) {
	const wave = Buffer.from(input.audio, "base64");
	if (wave.length < 46 || wave.length > 25 * 1024 * 1024 || wave.toString("ascii", 0, 4) !== "RIFF" || wave.toString("ascii", 8, 12) !== "WAVE" || wave.toString("ascii", 12, 16) !== "fmt " || wave.readUInt32LE(16) !== 16 || wave.readUInt16LE(20) !== 1 || wave.readUInt16LE(22) !== 1 || wave.readUInt32LE(24) !== 16000 || wave.readUInt16LE(34) !== 16 || wave.toString("ascii", 36, 40) !== "data" || wave.readUInt32LE(40) !== wave.length - 44 || (wave.length - 44) % 2 !== 0) throw new Error("Expected mono 16kHz PCM16 WAV");
	// An all-zero recording can produce words even with no signal. Keep every nonzero sample.
	if (wave.subarray(44).every(byte => byte === 0)) return "";
	const sherpa = require("sherpa-onnx-node");
	const recognizer = new sherpa.OfflineRecognizer({
		featConfig: { sampleRate: 16000, featureDim: 80 },
		modelConfig: { senseVoice: { model: input.model, language: input.language || "auto", useInverseTextNormalization: 1 }, tokens: input.tokens, numThreads: 2, provider: "cpu", debug: 0 },
	});
	const samples = new Float32Array((wave.length - 44) / 2);
	for (let index = 0; index < samples.length; index++) samples[index] = wave.readInt16LE(44 + index * 2) / 32768;
	const stream = recognizer.createStream();
	stream.acceptWaveform({ sampleRate: 16000, samples });
	recognizer.decode(stream);
	return recognizer.getResult(stream).text.trim();
}
try {
	process.stdout.write(JSON.stringify({ text: transcribe(JSON.parse(raw)) }));
} catch {
	process.stderr.write("Local voice recognition failed\n");
	process.exitCode = 1;
}
