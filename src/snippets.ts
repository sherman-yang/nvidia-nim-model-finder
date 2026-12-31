// Ready-to-run examples. The key is always read from the environment, never written into the code.
import type { ModelView } from "./view.ts";

export interface Snippet {
  id: "curl" | "python" | "javascript";
  title: string;
  code: string;
}

export function snippets(model: ModelView, base = "https://integrate.api.nvidia.com/v1"): Snippet[] {
  const { id } = model;
  if (model.kind === "embedding") {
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
  if (model.kind !== "chat") return [];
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
