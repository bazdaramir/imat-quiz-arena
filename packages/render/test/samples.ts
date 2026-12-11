import type { QuestionCardInput } from "../src/index.ts";

export const samples: Record<string, QuestionCardInput> = {
  biology: {
    number: 3,
    total: 10,
    topic: "Biology",
    text: "Which of the following organelles is the main site of ATP synthesis in eukaryotic cells?",
    options: ["Ribosome", "Mitochondrion", "Golgi apparatus", "Lysosome", "Smooth endoplasmic reticulum"],
  },
  chemistry: {
    number: 5,
    total: 10,
    topic: "Chemistry",
    text: "How many moles of $\\ce{O2}$ are needed to burn 2 mol of propane completely? $$\\ce{C3H8 + 5O2 -> 3CO2 + 4H2O}$$",
    options: ["5", "7.5", "10", "\\ce{2.5}", "15"],
    author: "chem_wizard",
  },
  math: {
    number: 7,
    total: 15,
    topic: "Mathematics",
    text: "Simplify $\\dfrac{\\frac{1}{x} - \\frac{1}{y}}{\\frac{1}{x^2} - \\frac{1}{y^2}}$ for $x \\neq \\pm y$.",
    options: [
      "$\\dfrac{xy}{x+y}$",
      "$\\dfrac{x+y}{xy}$",
      "$x - y$",
      "$\\dfrac{1}{x+y}$",
      "$\\dfrac{x^2y^2}{y-x}$",
    ],
  },
  physics: {
    number: 1,
    total: 5,
    topic: "Physics",
    text: "A body of mass $m = 2\\,\\text{kg}$ falls from rest for $t = 3\\,\\text{s}$ ($g \\approx 10\\,\\text{m/s}^2$). Its kinetic energy is:",
    options: ["90 J", "180 J", "900 J", "60 J", "300 J"],
  },
  logic: {
    number: 10,
    total: 10,
    topic: "Logical Reasoning",
    text: "All doctors in the hospital speak Italian. Some people who speak Italian also speak French. Which statement must be true?\nChoose the single best answer.",
    options: [
      "Some doctors speak French",
      "No doctor speaks French",
      "Every doctor speaks Italian",
      "Everyone who speaks French is a doctor",
      "Some French speakers are doctors",
    ],
  },
};

const diagram =
  "data:image/svg+xml;base64," +
  Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="260"><rect width="600" height="260" rx="18" fill="#ffffff" stroke="#14201b" stroke-width="3"/><circle cx="150" cy="130" r="70" fill="#e9b949"/><circle cx="450" cy="130" r="70" fill="#0e7c5a"/><line x1="220" y1="130" x2="380" y2="130" stroke="#14201b" stroke-width="6"/></svg>',
  ).toString("base64");

/** Stage 2 content: tables, lists, images, Persian text. */
export const richSamples: Record<string, QuestionCardInput> = {
  table: {
    number: 2,
    total: 10,
    topic: "Genetics",
    text: "A cross $Aa \\times Aa$ gives the Punnett square below. Which statement is **correct**?\n\n| | **A** | **a** |\n|:-:|:-:|:-:|\n| **A** | AA | Aa |\n| **a** | Aa | aa |\n\nConsider:\n1. genotype ratio\n2. phenotype ratio (*A* dominant)",
    options: [
      "Genotypes 1:2:1, phenotypes 3:1",
      "Genotypes 3:1",
      "All offspring are $Aa$",
      "Phenotypes 1:1",
      "Genotypes 1:1:1:1",
    ],
  },
  image: {
    number: 4,
    total: 5,
    topic: "Physics",
    text: "Two charged spheres are connected as in the diagram.\n\n![two spheres](asset:demo-1)\n\nWhat happens to the charge on each sphere?",
    options: ["It equalises", "It doubles", "It is unchanged", "It becomes zero", "It reverses sign"],
    assets: { "demo-1": { dataUri: diagram, width: 600, height: 260 } },
  },
  persian: {
    number: 6,
    total: 10,
    topic: "Chemistry",
    text: "Which gas is produced? $$\\ce{Zn + 2HCl -> ZnCl2 + H2}$$",
    options: ["$\\ce{H2}$", "$\\ce{Cl2}$", "$\\ce{O2}$", "$\\ce{HCl}$", "$\\ce{ZnCl2}$"],
  },
};

export const richReveals: Record<string, { correctIndex: number; explanation: string }> = {
  table: {
    correctIndex: 0,
    explanation: "The square has **1 AA : 2 Aa : 1 aa**, and since *A* is dominant the phenotypes are 3 : 1.",
  },
  image: { correctIndex: 0, explanation: "Charge flows until both spheres are at the same potential." },
  persian: {
    correctIndex: 0,
    explanation:
      "روی با اسید کلریدریک واکنش می‌دهد و گاز هیدروژن $\\ce{H2}$ آزاد می‌شود. This is a single displacement reaction.",
  },
};
