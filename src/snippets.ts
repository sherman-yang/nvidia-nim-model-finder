// Ready-to-run examples. The key is always read from the environment, never written into the code.
import type { ModelView } from "./view.ts";

export interface Snippet {
  id: "curl" | "python" | "javascript";
  title: string;
  code: string;
}

/** NVIDIA's own example, when it is a request body we can send as it is. */
function exampleBody(model: ModelView): string | null {
  const raw = model.endpoint?.example;
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" ? JSON.stringify(value, null, 2) : null;
  } catch {
    return null;
  }
}

const indent = (text: string, spaces: number): string => text.split("\n").join(`\n${" ".repeat(spaces)}`);

/** One word for the shell, whatever the text contains. */
const shellQuote = (text: string): string => `'${text.replaceAll("'", "'\\''")}'`;

/** JSON writes true, false and null; Python writes True, False and None. */
function python(value: unknown, depth = 0): string {
  const open = "    ".repeat(depth + 1);
  const close = "    ".repeat(depth);
  if (value === null) return "None";
  if (typeof value === "boolean") return value ? "True" : "False";
  if (Array.isArray(value)) return value.length === 0 ? "[]" : `[\n${value.map((v) => `${open}${python(v, depth + 1)},\n`).join("")}${close}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value);
    return entries.length === 0 ? "{}" : `{\n${entries.map(([k, v]) => `${open}${JSON.stringify(k)}: ${python(v, depth + 1)},\n`).join("")}${close}}`;
  }
  return JSON.stringify(value);
}

/** For a model with its own address: NVIDIA's documented route and example request. */
function ownAddress(model: ModelView): Snippet[] {
  const { url, method } = model.endpoint!;
  const body = exampleBody(model);
  const note = body ? "" : `# Fill in the request: ${model.cardUrl}\n`;
  const json = body ?? "{}";
  if (method !== "POST") {
    return [{ id: "curl", title: "cURL", code: `curl ${shellQuote(url)} \\\n  -H "Authorization: Bearer $NVIDIA_API_KEY"` }];
  }
  return [
    {
      id: "curl", title: "cURL",
      code: `${note}curl ${shellQuote(url)} \\
  -H "Authorization: Bearer $NVIDIA_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d ${shellQuote(json)}`
    },
    {
      id: "python", title: "Python",
      code: `${note}import os, requests

response = requests.post(
    ${JSON.stringify(url)},
    headers={"Authorization": f"Bearer {os.environ['NVIDIA_API_KEY']}"},
    json=${indent(python(JSON.parse(json)), 4)},
    timeout=300,
)
response.raise_for_status()
print(response.json())`
    },
    {
      id: "javascript", title: "JavaScript",
      code: `${note.replace("#", "//")}const response = await fetch(${JSON.stringify(url)}, {
  method: "POST",
  headers: {
    Authorization: \`Bearer \${process.env.NVIDIA_API_KEY}\`,
    "Content-Type": "application/json",
  },
  body: JSON.stringify(${indent(json, 2)}),
});
console.log(await response.json());`
    }
  ];
}

export function snippets(model: ModelView, base = "https://integrate.api.nvidia.com/v1"): Snippet[] {
  const { id } = model;
  if (model.callStyle === "none") return [];
  if (model.callStyle === "address") return ownAddress(model);
  if (model.callStyle === "embed") {
    return [
      {
        id: "curl", title: "cURL",
        code: `curl ${base}/embeddings \\
  -H "Authorization: Bearer $NVIDIA_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model": "${id}", "input": ["Hello"]}'`
      },
      {
        id: "python", title: "Python",
        code: `import os
from openai import OpenAI

client = OpenAI(base_url="${base}", api_key=os.environ["NVIDIA_API_KEY"])
result = client.embeddings.create(model="${id}", input=["Hello"])
print(len(result.data[0].embedding))`
      },
      {
        id: "javascript", title: "JavaScript",
        code: `import OpenAI from "openai";

const client = new OpenAI({ baseURL: "${base}", apiKey: process.env.NVIDIA_API_KEY });
const result = await client.embeddings.create({ model: "${id}", input: ["Hello"] });
console.log(result.data[0].embedding.length);`
      }
    ];
  }
  return [
    {
      id: "curl", title: "cURL",
      code: `curl -N ${base}/chat/completions \\
  -H "Authorization: Bearer $NVIDIA_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"model": "${id}", "messages": [{"role": "user", "content": "Hello"}], "stream": true}'`
    },
    {
      id: "python", title: "Python",
      code: `import os
from openai import OpenAI

client = OpenAI(base_url="${base}", api_key=os.environ["NVIDIA_API_KEY"])
stream = client.chat.completions.create(
    model="${id}",
    messages=[{"role": "user", "content": "Hello"}],
    stream=True,
)
for chunk in stream:
    if chunk.choices and chunk.choices[0].delta.content:
        print(chunk.choices[0].delta.content, end="", flush=True)`
    },
    {
      id: "javascript", title: "JavaScript",
      code: `import OpenAI from "openai";

const client = new OpenAI({ baseURL: "${base}", apiKey: process.env.NVIDIA_API_KEY });
const stream = await client.chat.completions.create({
  model: "${id}",
  messages: [{ role: "user", content: "Hello" }],
  stream: true,
});
for await (const chunk of stream) process.stdout.write(chunk.choices[0]?.delta?.content ?? "");`
    }
  ];
}
