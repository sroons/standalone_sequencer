import type { MidiPortInfo } from "./types";

export class MidiRouter {
  private midiAccess: MIDIAccess | null = null;

  private selectedOutputId: string | null = null;

  public async initialize(): Promise<MidiPortInfo[]> {
    if (!("requestMIDIAccess" in navigator)) {
      return [];
    }

    this.midiAccess = await navigator.requestMIDIAccess({ sysex: false });
    return this.listOutputs();
  }

  public listOutputs(): MidiPortInfo[] {
    if (!this.midiAccess) {
      return [];
    }

    return [...this.midiAccess.outputs.values()].map((output) => ({
      id: output.id,
      name: output.name ?? `MIDI Output ${output.id}`
    }));
  }

  public selectOutput(outputId: string | null): void {
    this.selectedOutputId = outputId;
  }

  public sendRaw(data: number[]): void {
    const output = this.getSelectedOutput();
    if (!output) {
      return;
    }
    output.send(data);
  }

  public sendClockStart(): void {
    this.sendRaw([0xfa]);
  }

  public sendClockStop(): void {
    this.sendRaw([0xfc]);
  }

  public panic(): void {
    for (let channel = 0; channel < 16; channel += 1) {
      this.sendRaw([0xb0 + channel, 120, 0]);
      this.sendRaw([0xb0 + channel, 121, 0]);
      this.sendRaw([0xb0 + channel, 123, 0]);
    }
  }

  private getSelectedOutput(): MIDIOutput | null {
    if (!this.midiAccess || !this.selectedOutputId) {
      return null;
    }

    return this.midiAccess.outputs.get(this.selectedOutputId) ?? null;
  }
}

