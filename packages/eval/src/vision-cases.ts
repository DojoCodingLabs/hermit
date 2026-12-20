import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Always "development" for public cases in this repository (docs/evals.md). */
export const VISION_SET = "development" as const;

export type VisionLang = "es-419" | "en";
export type VisionCategory = "receipt" | "document" | "sign" | "screenshot";

export interface VisionModelSpec {
  id: "visionpsy2-850m" | "visionpsy2-490m";
  repo: string;
  revision: string;
  license: "Apache-2.0";
  model: { filename: string; url: string; sha256: string; size: number };
  mmproj: { filename: string; url: string; sha256: string; size: number };
}

export interface VisionExpect {
  /** Every entry must match the normalized answer; an array entry passes if any alias matches. */
  mustContain: readonly (string | readonly string[])[];
  /** Optional distractors that must not appear in the normalized answer. */
  mustNotContain?: readonly string[];
}

export interface VisionCase {
  id: string;
  lang: VisionLang;
  category: VisionCategory;
  image: string;
  question: string;
  expect: VisionExpect;
}

const REV_850M = "b5bc085688ccfa7000829ebfdc23dee970940b05";
const REV_490M = "6cf5815fe06c87445e4870523d0d27b4225416c9";

/**
 * VisionPsy2 Q4_K_M-imat + shared Q8_0 mmproj builds from Tether AI Research, pinned by Hugging Face
 * commit revision and LFS SHA-256 (docs/research/visionpsy.md, #308).
 */
export const VISION_MODELS: Record<VisionModelSpec["id"], VisionModelSpec> = {
  "visionpsy2-850m": {
    id: "visionpsy2-850m",
    repo: "qvac/VisionPsy2-850M-GGUF",
    revision: REV_850M,
    license: "Apache-2.0",
    model: {
      filename: "VisionPsy2-850M-q4_k_m-imat.gguf",
      url: `https://huggingface.co/qvac/VisionPsy2-850M-GGUF/resolve/${REV_850M}/VisionPsy2-850M-q4_k_m-imat.gguf`,
      sha256: "099b4eb34a15721bcc30f0213b8e46de86b2a7a4408b9d3c27cb1770233b4c46",
      size: 463_741_120,
    },
    mmproj: {
      filename: "mmproj-VisionPsy2-850M-q8.gguf",
      url: `https://huggingface.co/qvac/VisionPsy2-850M-GGUF/resolve/${REV_850M}/mmproj-VisionPsy2-850M-q8.gguf`,
      sha256: "fb80f1cd24bc14b359cc19e5507bcd27b002b52bf82efe9e2810fed435cbc5d8",
      size: 113_564_288,
    },
  },
  "visionpsy2-490m": {
    id: "visionpsy2-490m",
    repo: "qvac/VisionPsy2-490M-GGUF",
    revision: REV_490M,
    license: "Apache-2.0",
    model: {
      filename: "VisionPsy2-490M-q4_k_m-imat.gguf",
      url: `https://huggingface.co/qvac/VisionPsy2-490M-GGUF/resolve/${REV_490M}/VisionPsy2-490M-q4_k_m-imat.gguf`,
      sha256: "4a4e4740e1867d54acaa0d1a2eb189c08e30e1a63a29ee93cd4e0da9116595be",
      size: 244_321_248,
    },
    mmproj: {
      filename: "mmproj-VisionPsy2-490M-q8.gguf",
      url: `https://huggingface.co/qvac/VisionPsy2-490M-GGUF/resolve/${REV_490M}/mmproj-VisionPsy2-490M-q8.gguf`,
      sha256: "fc5ef34ef2f6d5f87aa6876f678db20d1c49c2eaa3cd59a9e860309a4870a622",
      size: 113_564_288,
    },
  },
};

export const VISION_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../cases/vision");

/** 30 made-up images (15 Spanish, 15 English) across receipts, documents, signs, and text screenshots. */
export const VISION_CASES: readonly VisionCase[] = [
  // Spanish receipts (4)
  {
    id: "es-receipt-1",
    lang: "es-419",
    category: "receipt",
    image: "es-receipt-1.png",
    question: "¿Cuál es el total final a pagar en este recibo?",
    expect: { mustContain: [["6.045", "6,045", "6045"]] },
  },
  {
    id: "es-receipt-2",
    lang: "es-419",
    category: "receipt",
    image: "es-receipt-2.png",
    question: "¿Cuánto fue el descuento aplicado en este ticket?",
    expect: { mustContain: [["1.50", "1,50", "1.5"]] },
  },
  {
    id: "es-receipt-3",
    lang: "es-419",
    category: "receipt",
    image: "es-receipt-3.png",
    question: "¿En qué número de mesa fue esta cuenta y cuánto costó la tostada?",
    expect: { mustContain: ["7", ["6.50", "6,50", "6.5"]] },
  },
  {
    id: "es-receipt-4",
    lang: "es-419",
    category: "receipt",
    image: "es-receipt-4.png",
    question: "¿Cuánto recibió de cambio el cliente?",
    expect: { mustContain: [["7.20", "7,20", "7.2"]] },
  },

  // English receipts (4)
  {
    id: "en-receipt-1",
    lang: "en",
    category: "receipt",
    image: "en-receipt-1.png",
    question: "What is the final total on this receipt?",
    expect: { mustContain: ["20.79"] },
  },
  {
    id: "en-receipt-2",
    lang: "en",
    category: "receipt",
    image: "en-receipt-2.png",
    question: "What was the coupon discount on this receipt?",
    expect: { mustContain: [["2.00", "$2"]] },
  },
  {
    id: "en-receipt-3",
    lang: "en",
    category: "receipt",
    image: "en-receipt-3.png",
    question: "What is the order number and how much was the tip?",
    expect: { mustContain: ["418", ["3.00", "$3"]] },
  },
  {
    id: "en-receipt-4",
    lang: "en",
    category: "receipt",
    image: "en-receipt-4.png",
    question: "How much change is due on this receipt?",
    expect: { mustContain: ["15.50"] },
  },

  // Spanish documents (4)
  {
    id: "es-doc-1",
    lang: "es-419",
    category: "document",
    image: "es-doc-1.png",
    question: "¿Qué día, a qué hora y en qué consultorio es la cita?",
    expect: { mustContain: ["19", "10:30", "204"] },
  },
  {
    id: "es-doc-2",
    lang: "es-419",
    category: "document",
    image: "es-doc-2.png",
    question: "¿Cuál es el consumo en kWh y la fecha límite de pago?",
    expect: { mustContain: ["248", ["25/11/2026", "25 de noviembre"]] },
  },
  {
    id: "es-doc-3",
    lang: "es-419",
    category: "document",
    image: "es-doc-3.png",
    question: "¿De qué andén sale el autobús y cuál es el asiento?",
    expect: { mustContain: ["9", "14b"] },
  },
  {
    id: "es-doc-4",
    lang: "es-419",
    category: "document",
    image: "es-doc-4.png",
    question: "¿Cada cuántas horas se debe tomar el medicamento y durante cuántos días?",
    expect: { mustContain: ["8", "7"] },
  },

  // English documents (4)
  {
    id: "en-doc-1",
    lang: "en",
    category: "document",
    image: "en-doc-1.png",
    question: "What time is the appointment and what suite number is it in?",
    expect: { mustContain: ["2:15", "310"] },
  },
  {
    id: "en-doc-2",
    lang: "en",
    category: "document",
    image: "en-doc-2.png",
    question: "What is the amount due and the due date on this bill?",
    expect: { mustContain: ["58.40", ["november 28", "nov 28", "11/28"]] },
  },
  {
    id: "en-doc-3",
    lang: "en",
    category: "document",
    image: "en-doc-3.png",
    question: "Which platform, car, and seat are listed on this boarding pass?",
    expect: { mustContain: ["6", "3", "22a"] },
  },
  {
    id: "en-doc-4",
    lang: "en",
    category: "document",
    image: "en-doc-4.png",
    question: "How many tablets should be taken on day 1, and how many refills remain?",
    expect: { mustContain: ["2", ["0", "zero", "none", "no refill"]] },
  },

  // Spanish signs (4)
  {
    id: "es-sign-1",
    lang: "es-419",
    category: "sign",
    image: "es-sign-1.png",
    question: "¿A qué hora cierra la biblioteca los sábados?",
    expect: { mustContain: [["13:00", "1:00", "1 pm", "13"]] },
  },
  {
    id: "es-sign-2",
    lang: "es-419",
    category: "sign",
    image: "es-sign-2.png",
    question: "¿Cuánto cuesta estacionar los domingos?",
    expect: { mustContain: [["gratis", "gratuito", "0", "sin costo"]] },
  },
  {
    id: "es-sign-3",
    lang: "es-419",
    category: "sign",
    image: "es-sign-3.png",
    question: "¿Qué elevador está fuera de servicio y hasta qué hora?",
    expect: { mustContain: ["b", "12:30"] },
  },
  {
    id: "es-sign-4",
    lang: "es-419",
    category: "sign",
    image: "es-sign-4.png",
    question: "¿Cuál es el nombre de la red Wi-Fi y su contraseña?",
    expect: { mustContain: ["cafebrisa_invitados", "luna-4829"] },
  },

  // English signs (4)
  {
    id: "en-sign-1",
    lang: "en",
    category: "sign",
    image: "en-sign-1.png",
    question: "What time does the post office close on Saturday?",
    expect: { mustContain: ["12:30"] },
  },
  {
    id: "en-sign-2",
    lang: "en",
    category: "sign",
    image: "en-sign-2.png",
    question: "When is parking prohibited for street cleaning?",
    expect: { mustContain: ["tuesday", ["7", "7:00"], ["9", "9:00"]] },
  },
  {
    id: "en-sign-3",
    lang: "en",
    category: "sign",
    image: "en-sign-3.png",
    question: "Which elevator is out of service and when does it reopen?",
    expect: { mustContain: ["2", "4:30"] },
  },
  {
    id: "en-sign-4",
    lang: "en",
    category: "sign",
    image: "en-sign-4.png",
    question: "What is the Wi-Fi network name and password on this sign?",
    expect: { mustContain: ["harborbooks_guest", "cedar-7391"] },
  },

  // Spanish screenshots of text (3)
  {
    id: "es-screen-1",
    lang: "es-419",
    category: "screenshot",
    image: "es-screen-1.png",
    question: "Según esta conversación, ¿cuál es el código del portón nuevo?",
    expect: { mustContain: ["6492"] },
  },
  {
    id: "es-screen-2",
    lang: "es-419",
    category: "screenshot",
    image: "es-screen-2.png",
    question: "¿Cuál es el número de pedido y el código de entrega?",
    expect: { mustContain: ["nv-5190", "834"] },
  },
  {
    id: "es-screen-3",
    lang: "es-419",
    category: "screenshot",
    image: "es-screen-3.png",
    question: "¿Antes de qué hora hay que recoger las llaves y cuál es el correo de contacto?",
    expect: { mustContain: [["16:00", "4:00", "4 pm"], "reservas@pinos.example"] },
  },

  // English screenshots of text (3)
  {
    id: "en-screen-1",
    lang: "en",
    category: "screenshot",
    image: "en-screen-1.png",
    question: "According to the messages, what room and time did the Friday lab move to?",
    expect: { mustContain: ["4b", "11:30"] },
  },
  {
    id: "en-screen-2",
    lang: "en",
    category: "screenshot",
    image: "en-screen-2.png",
    question: "What is the order number and the locker pickup code?",
    expect: { mustContain: ["bk-9042", "5719"] },
  },
  {
    id: "en-screen-3",
    lang: "en",
    category: "screenshot",
    image: "en-screen-3.png",
    question: "What time must the gate pass be picked up before, and what is the host email?",
    expect: { mustContain: ["3:30", "cabin@lakeview.example"] },
  },
];
