// A stand-in for the hosted API and for the four data sources. Error texts are real ones.
import http from "node:http";
import type { AddressInfo } from "node:net";
import zlib from "node:zlib";

type Json = Record<string, any>;
export type Behaviour = (body: Json, response: http.ServerResponse, count: number) => void | Promise<void>;

export const sse = (response: http.ServerResponse, chunks: unknown[], { done = true } = {}): void => {
  response.writeHead(200, { "Content-Type": "text/event-stream" });
  for (const chunk of chunks) response.write(`data: ${JSON.stringify(chunk)}\n\n`);
  if (done) response.write("data: [DONE]\n\n");
  response.end();
};
export const fail = (response: http.ServerResponse, status: number, message: string, headers: Record<string, string> = {}): void => {
  response.writeHead(status, { "Content-Type": "application/json", ...headers });
  response.end(JSON.stringify({ error: { message, type: "BadRequestError", code: status } }));
};
export const delta = (d: Json, finish: string | null = null): Json => ({ choices: [{ index: 0, delta: d, finish_reason: finish }] });

export function say(response: http.ServerResponse, text: string, { reasoning = "", finish = "stop", prompt = 20, completion = 100 } = {}): void {
  const parts = text.match(/[\s\S]{1,12}/g) ?? [];
  sse(response, [
    ...(reasoning ? [delta({ reasoning_content: reasoning })] : []),
    ...parts.map((content) => delta({ content })),
    delta({}, finish),
    { choices: [], usage: { prompt_tokens: prompt, completion_tokens: completion } }
  ]);
}

/** Splits the arguments over two chunks, as real backends do. */
export function call(response: http.ServerResponse, calls: Array<[name: string, args: Json]>): void {
  sse(response, [
    ...calls.flatMap(([name, args], index) => {
      const text = JSON.stringify(args);
      const half = Math.ceil(text.length / 2);
      return [
        delta({ tool_calls: [{ index, id: `call_${index}`, type: "function", function: { name, arguments: text.slice(0, half) } }] }),
        delta({ tool_calls: [{ index, function: { arguments: text.slice(half) } }] })
      ];
    }),
    delta({}, "tool_calls")
  ]);
}

const lastUser = (body: Json): string => {
  const content = body.messages.findLast((m: Json) => m.role === "user").content;
  return typeof content === "string" ? content : content.map((p: Json) => p.text ?? "").join(" ");
};

/** Does every task correctly and names its window of 131072 tokens in the refusal. */
export const good: Behaviour = (body, response) => {
  const text = lastUser(body);
  if (body.max_tokens > 131_072) {
    return fail(response, 400, `max_tokens=${body.max_tokens}cannot be greater than max_model_len=max_total_tokens=131072. Please request fewer output tokens.`);
  }
  if (body.tool_choice === "required") return call(response, [["search_files", { query: "hello" }]]);
  if (body.response_format) return say(response, '{"city":"Vancouver","population":662248,"coastal":true}');
  if (/Compare the weather/.test(text)) return call(response, [["get_weather", { city: "Calgary" }], ["get_weather", { city: "Tokyo" }]]);
  if (/weather in Calgary/.test(text)) return call(response, [["get_weather", { city: "Calgary", unit: "celsius" }]]);
  if (/Design review/.test(text)) return call(response, [["create_event", { title: "Design review", date: "2027-03-14", duration_minutes: 45 }]]);
  if (/17 \+ 25/.test(text)) return say(response, "42");
  if (/A-1042/.test(text)) {
    const answers = body.messages.filter((m: Json) => m.role === "tool").length;
    if (answers === 0) return call(response, [["lookup_order", { order_id: "A-1042" }]]);
    if (answers === 1) return call(response, [["get_shipment", { tracking_number: "TRK-88315" }]]);
    return say(response, "Your order arrives on February 19, 2027.");
  }
  if (/color fills/.test(text)) return say(response, "Red");
  if (/bat and a ball/.test(text)) return say(response, "5 cents", { reasoning: body.chat_template_kwargs ? "Let x be the ball." : "" });
  return say(response, "1 2 3 4 5 6 7 8 9 10");
};

/** Wrong argument type, a tool for a sum, and a guess instead of the second lookup. */
export const sloppy: Behaviour = (body, response, count) => {
  const text = lastUser(body);
  if (/Design review/.test(text)) return call(response, [["create_event", { title: "Design review", date: "2027-03-14", duration_minutes: "45" }]]);
  if (/17 \+ 25/.test(text)) return call(response, [["search_files", { query: "17+25" }]]);
  if (/A-1042/.test(text)) return body.messages.length > 1 ? say(response, "It arrives soon.") : call(response, [["lookup_order", { order_id: "A-1042" }]]);
  return good(body, response, count);
};

export interface Fake {
  base: string;
  requests: Array<{ path: string; body: Json; headers: http.IncomingHttpHeaders }>;
  close(): Promise<void>;
}

export async function fakeNim(models: Record<string, Behaviour>, files: Record<string, unknown | Buffer> = {}): Promise<Fake> {
  const requests: Fake["requests"] = [];
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://fake");
    if (request.method === "GET") {
      const file = files[url.pathname] ?? (url.pathname === "/v1/models" ? { data: Object.keys(models).map((id) => ({ id })) } : undefined);
      requests.push({ path: url.pathname, body: {}, headers: request.headers });
      if (file === undefined) return fail(response, 404, "not found");
      if (typeof file === "function") return file(request, response);
      response.end(Buffer.isBuffer(file) ? file : JSON.stringify(file));
      return;
    }
    let text = "";
    for await (const chunk of request) text += chunk;
    const body = JSON.parse(text);
    requests.push({ path: url.pathname, body, headers: request.headers });
    const behaviour = models[body.model];
    if (!behaviour) return fail(response, 404, "model not found");
    await behaviour(body, response, requests.filter((r) => r.body.model === body.model).length);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); })
  };
}

/** A ZIP with one deflated file. */
export function zipOf(name: string, text: string): Buffer {
  const data = zlib.deflateRawSync(Buffer.from(text));
  const title = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt16LE(title.length, 26);
  const entry = Buffer.alloc(46);
  entry.writeUInt32LE(0x02014b50, 0);
  entry.writeUInt16LE(8, 10);
  entry.writeUInt32LE(data.length, 20);
  entry.writeUInt16LE(title.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + title.length, 12);
  end.writeUInt32LE(30 + title.length + data.length, 16);
  return Buffer.concat([local, title, data, entry, title, end]);
}
