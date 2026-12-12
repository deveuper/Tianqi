import { MAX_TERMINAL_REPLAY_BUFFER } from "../../shared/types/terminal";

const BLOCK_SIZE = 4096;

/** Store full blocks plus one tail, and join them only when a snapshot is requested. */
export class TerminalReplayBuffer {
	private blocks: string[] = [];
	private length = 0;

	append(data: string): void {
		if (data.length >= MAX_TERMINAL_REPLAY_BUFFER) {
			this.blocks = [];
			this.length = 0;
			data = data.slice(-MAX_TERMINAL_REPLAY_BUFFER);
		}
		this.length += data.length;
		const tail = this.blocks.at(-1);
		let offset = 0;
		if (tail !== undefined && tail.length < BLOCK_SIZE) {
			offset = Math.min(data.length, BLOCK_SIZE - tail.length);
			this.blocks[this.blocks.length - 1] = tail + data.slice(0, offset);
		}
		for (; offset < data.length; offset += BLOCK_SIZE) {
			this.blocks.push(data.slice(offset, offset + BLOCK_SIZE));
		}
		const discard = Math.floor((this.length - MAX_TERMINAL_REPLAY_BUFFER) / BLOCK_SIZE);
		if (discard > 0) {
			this.blocks.splice(0, discard);
			this.length -= discard * BLOCK_SIZE;
		}
	}

	text(): string {
		return this.blocks.join("").slice(-MAX_TERMINAL_REPLAY_BUFFER);
	}
}
