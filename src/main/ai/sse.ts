export interface SseEvent {
  data: string;
  event?: string;
}

/**
 * Incremental SSE parser. It deliberately keeps CR at the end of a chunk until
 * the next chunk arrives, because that CR may be the first half of CRLF.
 */
export class SseParser {
  private lineBuffer = "";
  private dataLines: string[] = [];
  private eventType: string | undefined;

  push(chunk: string, endOfStream = false): SseEvent[] {
    this.lineBuffer += chunk;
    const events: SseEvent[] = [];

    while (true) {
      const lineEnd = this.lineBuffer.search(/[\r\n]/);
      if (lineEnd < 0) break;

      const terminator = this.lineBuffer[lineEnd];
      if (terminator === "\r" && lineEnd === this.lineBuffer.length - 1 && !endOfStream) break;

      const terminatorLength =
        terminator === "\r" && this.lineBuffer[lineEnd + 1] === "\n" ? 2 : 1;
      const line = this.lineBuffer.slice(0, lineEnd);
      this.lineBuffer = this.lineBuffer.slice(lineEnd + terminatorLength);
      const event = this.consumeLine(line);
      if (event) events.push(event);
    }

    if (endOfStream) {
      if (this.lineBuffer.length > 0) {
        const event = this.consumeLine(this.lineBuffer);
        if (event) events.push(event);
        this.lineBuffer = "";
      }

      // Real-world providers occasionally omit the final empty line. Flushing
      // here preserves the last data event; provider adapters still validate
      // their own explicit termination marker afterwards.
      const finalEvent = this.dispatchEvent();
      if (finalEvent) events.push(finalEvent);
    }

    return events;
  }

  private consumeLine(line: string): SseEvent | undefined {
    if (line === "") return this.dispatchEvent();
    if (line.startsWith(":")) return undefined;

    const colon = line.indexOf(":");
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);

    if (field === "data") this.dataLines.push(value);
    else if (field === "event") this.eventType = value;
    return undefined;
  }

  private dispatchEvent(): SseEvent | undefined {
    const hasData = this.dataLines.length > 0;
    const event = hasData
      ? {
          data: this.dataLines.join("\n"),
          ...(this.eventType ? { event: this.eventType } : {}),
        }
      : undefined;
    this.dataLines = [];
    this.eventType = undefined;
    return event;
  }
}

export async function* readSseEvents(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
): AsyncGenerator<SseEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  let reachedEnd = false;

  try {
    while (true) {
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      const { done, value } = await reader.read();
      if (signal.aborted) throw new DOMException("Aborted", "AbortError");

      if (done) {
        reachedEnd = true;
        for (const event of parser.push(decoder.decode(), true)) yield event;
        return;
      }

      for (const event of parser.push(decoder.decode(value, { stream: true }))) yield event;
    }
  } finally {
    if (!reachedEnd) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
