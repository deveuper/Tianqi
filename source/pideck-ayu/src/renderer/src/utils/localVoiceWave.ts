import { VOICE_TRANSCRIPTION_MAX_AUDIO_BYTES } from "../../../shared/voiceTranscriptionConfig";

/** Canonical mono PCM16 WAV understood by the independent local recognizer. */
export function encodeLocalVoiceWave(channels: readonly Float32Array[]): ArrayBuffer {
	const samples = channels[0]?.length ?? 0;
	if (!samples || channels.some((channel) => channel.length !== samples) || samples * 2 + 44 > VOICE_TRANSCRIPTION_MAX_AUDIO_BYTES) throw new Error("Invalid local audio");
	const wave = new ArrayBuffer(44 + samples * 2);
	const view = new DataView(wave);
	const label = (offset: number, value: string) => {
		for (let index = 0; index < value.length; index++) view.setUint8(offset + index, value.charCodeAt(index));
	};
	label(0, "RIFF");
	view.setUint32(4, wave.byteLength - 8, true);
	label(8, "WAVE");
	label(12, "fmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, 16000, true);
	view.setUint32(28, 32000, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	label(36, "data");
	view.setUint32(40, samples * 2, true);
	for (let index = 0; index < samples; index++) {
		let sample = 0;
		for (const channel of channels) sample += channel[index] ?? 0;
		sample = Math.max(-1, Math.min(1, sample / channels.length));
		view.setInt16(44 + index * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
	}
	return wave;
}

export async function convertRecordingToLocalWave(audio: Blob): Promise<ArrayBuffer> {
	const context = new AudioContext({ sampleRate: 16000 });
	try {
		const decoded = await context.decodeAudioData(await audio.arrayBuffer());
		return encodeLocalVoiceWave(Array.from({ length: decoded.numberOfChannels }, (_, index) => decoded.getChannelData(index)));
	} finally {
		await context.close();
	}
}
