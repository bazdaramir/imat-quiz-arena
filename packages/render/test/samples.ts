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
