/** Normalized microphone RMS, with a small noise floor; never synthesizes activity. */
export function microphoneWaveformLevel(samples: Float32Array): number {
	if (!samples.length) return 0;
	let energy = 0;
	for (const sample of samples) energy += Number.isFinite(sample) ? sample * sample : 0;
	const rms = Math.sqrt(energy / samples.length);
	return rms <= 0.003 ? 0 : Math.min(1, Math.sqrt(rms) * 2);
}

export function appendMicrophoneWaveform(previous: readonly number[], level: number, capacity = 72): number[] {
	const size = Math.max(1, Math.floor(capacity));
	return [...(size > 1 ? previous.slice(1 - size) : []), Math.max(0, Math.min(1, Number.isFinite(level) ? level : 0))];
}
