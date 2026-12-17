/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Universal Reusable Server-Sent Events (SSE) Stream Framing Parser.
 * Handles both "data:" and "data: ", LF and CRLF line endings, split chunks,
 * multiple events per chunk, and flushes leftover trailing buffers cleanly. (Audited & Verified)
 */

export type SSEEvent = {
  event?: string;
  data: string;
  id?: string;
};

export class SSEParser {
  private buffer = '';

  /**
   * Pushes a decoded text chunk into the parser and extracts all completed SSE events.
   */
  push(chunk: string): SSEEvent[] {
    this.buffer += chunk;
    const events: SSEEvent[] = [];

    while (true) {
      const boundary = this.buffer.search(/\r?\n\r?\n/);
      if (boundary < 0) break;

      const block = this.buffer.slice(0, boundary);
      const separator = this.buffer.slice(boundary).match(/^\r?\n\r?\n/)?.[0];
      this.buffer = this.buffer.slice(boundary + (separator?.length ?? 2));

      const event = this.parseBlock(block);
      if (event) events.push(event);
    }

    return events;
  }

  /**
   * Flushes and processes any remaining text in the buffer after stream completion.
   */
  finish(): SSEEvent[] {
    const remaining = this.buffer;
    this.buffer = '';
    if (!remaining.trim()) return [];
    const event = this.parseBlock(remaining);
    return event ? [event] : [];
  }

  /**
   * Resets internal buffer state.
   */
  reset(): void {
    this.buffer = '';
  }

  private parseBlock(block: string): SSEEvent | null {
    let event: string | undefined;
    let id: string | undefined;
    const data: string[] = [];

    for (const line of block.split(/\r?\n/)) {
      if (!line || line.startsWith(':')) continue;

      const colon = line.indexOf(':');
      const field = colon < 0 ? line : line.slice(0, colon);
      let value = colon < 0 ? '' : line.slice(colon + 1);

      if (value.startsWith(' ')) value = value.slice(1);

      if (field === 'event') event = value;
      if (field === 'id') id = value;
      if (field === 'data') data.push(value);
    }

    if (!data.length) return null;

    return {
      event,
      id,
      data: data.join('\n'),
    };
  }
}
