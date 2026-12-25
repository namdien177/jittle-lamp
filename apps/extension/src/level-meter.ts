// The live loudness as a row of bars: the newest measurement on the right, older ones moving left.
// Used in the recorder bar, the voice setup and the transcript panel.

export const levelMeterStyles = `
  .jl-meter { display: inline-flex; align-items: center; gap: 2px; height: 14px; }
  .jl-meter span {
    display: block; flex: 0 0 auto; width: 2px; height: 100%; border-radius: 1px; background: currentColor;
    transform: scaleY(var(--jl-meter-rest, .16)); transition: transform 110ms linear;
  }
  .jl-meter[data-wide="true"] { display: flex; gap: 3px; height: 32px; overflow: hidden; justify-content: space-between; }
  .jl-meter[data-wide="true"] span { width: 3px; border-radius: 1.5px; --jl-meter-rest: .1; }
  @media (prefers-reduced-motion: reduce) {
    .jl-meter span { transition: none; }
    /* A small one stands still. A wide one is there to be read, so it still answers to the voice. */
    .jl-meter:not([data-wide="true"]) span { transform: scaleY(.45) !important; }
  }
`;

const quietScale = 0.16;

export class LevelMeter {
  private readonly bars: HTMLSpanElement[];
  private readonly levels: number[];

  constructor(element: HTMLElement, barCount: number) {
    element.classList.add("jl-meter");
    element.setAttribute("aria-hidden", "true");
    this.bars = Array.from({ length: barCount }, () => element.ownerDocument.createElement("span"));
    this.levels = this.bars.map(() => 0);
    element.replaceChildren(...this.bars);
  }

  push(level: number): void {
    this.levels.shift();
    this.levels.push(level);
    this.draw();
  }

  rest(): void {
    if (this.levels.every((level) => level === 0)) return;
    this.levels.fill(0);
    this.draw();
  }

  private draw(): void {
    this.bars.forEach((bar, index) => {
      const scale = quietScale + (1 - quietScale) * (this.levels[index]! / 100);
      bar.style.transform = `scaleY(${scale.toFixed(3)})`;
    });
  }
}
