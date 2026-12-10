/** Topic tree seed (Q1). Unlimited depth is supported; we seed two levels. */
export interface TopicSeed {
  name: string;
  slug: string;
  aliases?: string[];
  children?: TopicSeed[];
}

export const TOPIC_TREE: TopicSeed[] = [
  {
    name: "Reading & General Knowledge",
    slug: "reading",
    aliases: ["gk", "general", "reading"],
    children: [
      { name: "Reading Comprehension", slug: "comprehension" },
      { name: "General Knowledge", slug: "general_knowledge" },
    ],
  },
  {
    name: "Logical Reasoning",
    slug: "logic",
    aliases: ["logic", "lr"],
    children: [
      { name: "Critical Thinking", slug: "critical_thinking" },
      { name: "Problem Solving", slug: "problem_solving" },
    ],
  },
  {
    name: "Biology",
    slug: "biology",
    aliases: ["bio"],
    children: [
      { name: "Cell Biology", slug: "cell" },
      {
        name: "Genetics",
        slug: "genetics",
        children: [{ name: "Mendelian Inheritance", slug: "mendelian" }],
      },
      { name: "Human Physiology", slug: "physiology" },
      { name: "Biochemistry", slug: "biochemistry" },
    ],
  },
  {
    name: "Chemistry",
    slug: "chemistry",
    aliases: ["chem"],
    children: [
      { name: "General Chemistry", slug: "general" },
      { name: "Organic Chemistry", slug: "organic" },
      { name: "Stoichiometry", slug: "stoichiometry" },
    ],
  },
  {
    name: "Mathematics",
    slug: "mathematics",
    aliases: ["math", "maths"],
    children: [
      { name: "Algebra", slug: "algebra" },
      { name: "Geometry", slug: "geometry" },
      { name: "Probability & Statistics", slug: "probability" },
    ],
  },
  {
    name: "Physics",
    slug: "physics",
    aliases: ["phys", "phy"],
    children: [
      { name: "Mechanics", slug: "mechanics" },
      { name: "Electricity & Magnetism", slug: "electricity" },
      { name: "Thermodynamics", slug: "thermodynamics" },
    ],
  },
];

/** Flattens the tree to rows with ltree paths (e.g. biology.genetics.mendelian). */
export function flattenTopics(
  tree = TOPIC_TREE,
  prefix = "",
): { name: string; path: string; slug: string; sortOrder: number }[] {
  const out: { name: string; path: string; slug: string; sortOrder: number }[] = [];
  tree.forEach((t, i) => {
    const path = prefix ? `${prefix}.${t.slug}` : t.slug;
    out.push({ name: t.name, path, slug: t.slug, sortOrder: i });
    if (t.children) out.push(...flattenTopics(t.children, path));
  });
  return out;
}

export const TOPIC_ALIASES: Record<string, string> = Object.fromEntries(
  TOPIC_TREE.flatMap((t) => (t.aliases ?? []).map((a) => [a, t.slug] as const)),
);
