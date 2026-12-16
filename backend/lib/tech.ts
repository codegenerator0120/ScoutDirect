export const techCatalog: Record<string, string[]> = {
  frontend: ["React", "Next.js", "Vue.js", "Angular", "Svelte", "JavaScript", "TypeScript"],
  backend: ["Node.js", "Python", "Django", "FastAPI", "PHP", "Laravel", "Java", "Spring Boot", "C#", ".NET", "Golang", "Ruby", "Rust", "Elixir"],
  mobile: ["React Native", "Flutter", "Swift", "Kotlin"],
  ai: ["OpenAI", "LLM", "RAG", "PyTorch", "TensorFlow", "LangChain", "Computer Vision", "NLP"],
  cloud: ["AWS", "Azure", "Google Cloud", "GCP", "Docker", "Kubernetes", "Terraform", "CI/CD"],
  automation: ["n8n", "Zapier", "Make", "Power Automate", "Bubble"],
  database: ["PostgreSQL", "MySQL", "MongoDB", "SQL Server", "Redis", "Supabase"],
};

const aliases: Record<string, string> = {
  reactjs: "React",
  react: "React",
  "nextjs": "Next.js",
  "next.js": "Next.js",
  vue: "Vue.js",
  vuejs: "Vue.js",
  golang: "Golang",
  go: "Golang",
  node: "Node.js",
  nodejs: "Node.js",
  "node.js": "Node.js",
  typescript: "TypeScript",
  javascript: "JavaScript",
  ts: "TypeScript",
  js: "JavaScript",
  postgres: "PostgreSQL",
  postgresql: "PostgreSQL",
  k8s: "Kubernetes",
  gcp: "Google Cloud",
  "google cloud": "Google Cloud",
  csharp: "C#",
  "c#": "C#",
  dotnet: ".NET",
  ".net": ".NET",
  fastapi: "FastAPI",
  langchain: "LangChain",
  openai: "OpenAI",
  pytorch: "PyTorch",
  tensorflow: "TensorFlow",
};

export type TechMatch = { name: string; category: string };

export function classifyTechnologies(text: string): TechMatch[] {
  const blob = String(text || "");
  const found = new Map<string, TechMatch>();
  for (const [category, names] of Object.entries(techCatalog)) {
    for (const name of names) {
      const re = new RegExp("(?:^|[^A-Za-z0-9.+#])" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+") + "(?:[^A-Za-z0-9.+#]|$)", "i");
      if (re.test(blob)) found.set(name, { name, category: category === "ai" ? "ai" : category });
    }
  }
  for (const [alias, name] of Object.entries(aliases)) {
    const re = new RegExp("(?:^|[^A-Za-z0-9.+#])" + alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?:[^A-Za-z0-9.+#]|$)", "i");
    if (!re.test(blob)) continue;
    for (const [category, names] of Object.entries(techCatalog)) {
      if (names.includes(name) || (name === "Golang" && names.includes("Go"))) {
        found.set(name === "Go" ? "Golang" : name, { name: name === "Go" ? "Golang" : name, category: category === "ai" ? "ai" : category });
        break;
      }
    }
  }
  return [...found.values()];
}
