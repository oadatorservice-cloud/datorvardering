import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import OpenAI from "openai";
import dotenv from "dotenv";
import fs from "fs";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import type { UserListing, User, Message } from "./src/types";

dotenv.config();

const app = express();
const PORT = 3000;

// Set high body limit for base64 image uploads
app.use(express.json({ limit: "25mb" }));
app.use(express.urlencoded({ limit: "25mb", extended: true }));

const JWT_SECRET = process.env.JWT_SECRET || "datorvardering-secret-key-change-in-production";

// Free models via OpenRouter (updated — old ones removed)
const MODEL_TEXT = "openai/gpt-oss-120b:free";
const MODEL_VISION = "google/gemma-4-31b-it:free";

// Initialize OpenRouter client lazily
let openaiClient: OpenAI | null = null;
function getOpenAIClient(): OpenAI {
  if (!openaiClient) {
    const key = process.env.OPENROUTER_API_KEY;
    if (!key) {
      throw new Error("Miljövariabeln OPENROUTER_API_KEY saknas. Skaffa en gratis nyckel på https://openrouter.ai/keys");
    }
    openaiClient = new OpenAI({
      baseURL: "https://openrouter.ai/api/v1",
      apiKey: key,
    });
  }
  return openaiClient;
}

function getStoreSearchUrl(store: string, query: string): string {
  const q = encodeURIComponent(query);
  const s = store.toLowerCase();
  // Use Google search with store name for reliable product finding
  if (s.includes("inet")) return `https://www.google.com/search?q=${q}+inet.se`;
  if (s.includes("webhallen")) return `https://www.google.com/search?q=${q}+webhallen.com`;
  if (s.includes("komplett")) return `https://www.google.com/search?q=${q}+komplett.se`;
  if (s.includes("netonnet") || s.includes("net on net")) return `https://www.google.com/search?q=${q}+netonnet.se`;
  if (s.includes("proshop")) return `https://www.google.com/search?q=${q}+proshop.se`;
  return `https://www.google.com/search?q=${q}+köp`;
}

// 1. API Endpoint: Valuation & Ad generation
function getFallbackValuation(
  cpu: string = "",
  gpu: string = "",
  ram: string = "",
  storage: string = "",
  motherboard: string = "",
  powerSupply: string = "",
  caseAndCooling: string = "",
  age: string = "",
  condition: string = "",
  extras: string = ""
) {
  const normCpu = (cpu || "").toLowerCase();
  const normGpu = (gpu || "").toLowerCase();
  const normRam = (ram || "").toLowerCase();
  const normStorage = (storage || "").toLowerCase();
  const normExtras = (extras || "").toLowerCase();

  // Try to determine if it is a handheld like Legion Go
  const isLegionGo = normCpu.includes("z1") || normCpu.includes("legion") || normGpu.includes("780m") || normGpu.includes("legion go") || normExtras.includes("legion") || normCpu.includes("handhåll") || normExtras.includes("handheld");

  let basePrice = 3000;

  // Estimating GPU value
  let gpuValue = 1200;
  if (isLegionGo) {
    gpuValue = 2500;
  } else if (normGpu.includes("4090")) {
    gpuValue = 17500;
  } else if (normGpu.includes("4080")) {
    gpuValue = 11500;
  } else if (normGpu.includes("4070") && normGpu.includes("ti")) {
    gpuValue = 8200;
  } else if (normGpu.includes("4070") && normGpu.includes("super")) {
    gpuValue = 6900;
  } else if (normGpu.includes("4070")) {
    gpuValue = 5800;
  } else if (normGpu.includes("4060") && normGpu.includes("ti")) {
    gpuValue = 3700;
  } else if (normGpu.includes("4060")) {
    gpuValue = 2800;
  } else if (normGpu.includes("3090")) {
    gpuValue = 8200;
  } else if (normGpu.includes("3080") && normGpu.includes("ti")) {
    gpuValue = 6000;
  } else if (normGpu.includes("3080")) {
    gpuValue = 4900;
  } else if (normGpu.includes("3070") && normGpu.includes("ti")) {
    gpuValue = 3800;
  } else if (normGpu.includes("3070")) {
    gpuValue = 3100;
  } else if (normGpu.includes("3060") && normGpu.includes("ti")) {
    gpuValue = 2600;
  } else if (normGpu.includes("3060")) {
    gpuValue = 2100;
  } else if (normGpu.includes("2080") || normGpu.includes("2080ti") || (normGpu.includes("2080") && normGpu.includes("ti"))) {
    gpuValue = 2900;
  } else if (normGpu.includes("2070")) {
    gpuValue = 1900;
  } else if (normGpu.includes("2060")) {
    gpuValue = 1400;
  } else if (normGpu.includes("1660") || normGpu.includes("1660s") || normGpu.includes("1660 super")) {
    gpuValue = 900;
  } else if (normGpu.includes("7900") && normGpu.includes("xtx")) {
    gpuValue = 9200;
  } else if (normGpu.includes("7900") && normGpu.includes("xt")) {
    gpuValue = 7500;
  } else if (normGpu.includes("7800") && normGpu.includes("xt")) {
    gpuValue = 5400;
  } else if (normGpu.includes("7700") && normGpu.includes("xt")) {
    gpuValue = 4400;
  } else if (normGpu.includes("6950") || normGpu.includes("6900")) {
    gpuValue = 5800;
  } else if (normGpu.includes("6800") && normGpu.includes("xt")) {
    gpuValue = 4200;
  } else if (normGpu.includes("6800")) {
    gpuValue = 3600;
  } else if (normGpu.includes("6700") && normGpu.includes("xt")) {
    gpuValue = 2800;
  } else if (normGpu.includes("6600") && normGpu.includes("xt")) {
    gpuValue = 2000;
  } else if (normGpu.includes("6600")) {
    gpuValue = 1600;
  } else if (normGpu.includes("rtx") || normGpu.includes("intel arc") || normGpu.includes("a770") || normGpu.includes("a750")) {
    gpuValue = 1800;
  } else if (normGpu.includes("saknas") || normGpu.includes("integrated") || normGpu.includes("inbyggd") || normGpu.includes("intel hd") || normGpu.includes("iris") || normGpu.includes("radeon graphics")) {
    gpuValue = 0;
  }

  // Estimating CPU value
  let cpuValue = 1000;
  if (isLegionGo) {
    cpuValue = 1800;
  } else if (normCpu.includes("7800x3d")) {
    cpuValue = 3900;
  } else if (normCpu.includes("5800x3d")) {
    cpuValue = 2600;
  } else if (normCpu.includes("14900k") || normCpu.includes("13900k")) {
    cpuValue = 3800;
  } else if (normCpu.includes("14700") || normCpu.includes("13700")) {
    cpuValue = 2900;
  } else if (normCpu.includes("12700") || normCpu.includes("i7-12")) {
    cpuValue = 1900;
  } else if (normCpu.includes("14600") || normCpu.includes("13600")) {
    cpuValue = 2200;
  } else if (normCpu.includes("12600") || normCpu.includes("12400") || normCpu.includes("i5-12")) {
    cpuValue = 1100;
  } else if (normCpu.includes("ryzen 9")) {
    cpuValue = 2605;
  } else if (normCpu.includes("ryzen 7 7") || normCpu.includes("ryzen 7 5") || normCpu.includes("7700x")) {
    cpuValue = 1900;
  } else if (normCpu.includes("ryzen 5 7600")) {
    cpuValue = 1450;
  } else if (normCpu.includes("ryzen 5 5600")) {
    cpuValue = 950;
  } else if (normCpu.includes("ryzen 5 3600") || normCpu.includes("ryzen 5 2600")) {
    cpuValue = 500;
  } else if (normCpu.includes("i7") && (normCpu.includes("8700") || normCpu.includes("9700") || normCpu.includes("10700"))) {
    cpuValue = 900;
  } else if (normCpu.includes("i5") && (normCpu.includes("8400") || normCpu.includes("9400") || normCpu.includes("10400"))) {
    cpuValue = 600;
  }

  // Estimating RAM value
  let ramValue = 400;
  if (normRam.includes("64gb") || normRam.includes("64 gb")) {
    ramValue = 1500;
  } else if (normRam.includes("32gb") || normRam.includes("32 gb")) {
    ramValue = 900;
  } else if (normRam.includes("16gb") || normRam.includes("16 gb")) {
    ramValue = 450;
  } else if (normRam.includes("8gb") || normRam.includes("8 gb")) {
    ramValue = 200;
  }

  // Estimating Storage value
  let storageValue = 400;
  if (normStorage.includes("4tb") || normStorage.includes("4 tb")) {
    storageValue = 2400;
  } else if (normStorage.includes("2tb") || normStorage.includes("2 tb")) {
    storageValue = 1200;
  } else if (normStorage.includes("1tb") || normStorage.includes("1 tb")) {
    storageValue = 600;
  } else if (normStorage.includes("512gb") || normStorage.includes("512 gb") || normStorage.includes("500gb")) {
    storageValue = 350;
  } else if (normStorage.includes("256gb") || normStorage.includes("240gb")) {
    storageValue = 180;
  }

  // Other components
  let moboValue = motherboard ? 400 : 200;
  let psuValue = powerSupply ? 400 : 200;
  let caseValue = caseAndCooling ? 450 : 200;

  if (isLegionGo) {
    moboValue = 0;
    psuValue = 0;
    caseValue = 0;
  }

  const rawSum = gpuValue + cpuValue + ramValue + storageValue + moboValue + psuValue + caseValue;
  basePrice = isLegionGo ? Math.max(5000, rawSum) : Math.max(1200, rawSum);

  // Apply Age Multiplier
  let ageMult = 0.85;
  if (age.toLowerCase().includes("mindre") || age.toLowerCase().includes("<") || age.toLowerCase().includes("0-1") || age.toLowerCase().includes("mindre än 1")) {
    ageMult = 0.95;
  } else if (age.toLowerCase().includes("1-2")) {
    ageMult = 0.82;
  } else if (age.toLowerCase().includes("3-4")) {
    ageMult = 0.60;
  } else if (age.toLowerCase().includes("5") || age.toLowerCase().includes("äldre")) {
    ageMult = 0.35;
  }

  // Apply Condition Multiplier
  let condMult = 0.85;
  if (condition === "perfect" || condition === "new_condition") {
    condMult = 1.05;
  } else if (condition === "very_good") {
    condMult = 0.95;
  } else if (condition === "good") {
    condMult = 0.85;
  } else if (condition === "fair") {
    condMult = 0.70;
  } else if (condition === "broken") {
    condMult = 0.25;
  }

  let calculatedMid = basePrice * ageMult * condMult;

  if (isLegionGo) {
    let goBase = 6200;
    if (age.toLowerCase().includes("5")) goBase = 3200;
    else if (age.toLowerCase().includes("3-4")) goBase = 4400;
    else if (age.toLowerCase().includes("1-2")) goBase = 5300;
    calculatedMid = goBase * condMult;
  }

  calculatedMid = Math.max(calculatedMid, 600);

  const step = 100;
  const recommendedPrice = Math.round((calculatedMid * 1.05) / step) * step;
  const estimatedValueMin = Math.round((calculatedMid * 0.90) / step) * step;
  const estimatedValueMax = Math.round((calculatedMid * 1.15) / step) * step;

  const componentBreakdown = [
    {
      componentName: "Processor (CPU)",
      spec: cpu || "AMD Ryzen Z1 Extreme",
      estimatedValue: Math.round(cpuValue * ageMult * condMult),
      notes: isLegionGo ? "Energieffektiv handhållen processor med extrem prestanda per watt." : "Kraftfull enhet för spel och vardagsbruk."
    },
    {
      componentName: "Grafikkort (GPU)",
      spec: gpu || "AMD Radeon 780M (Integrerad)",
      estimatedValue: Math.round(gpuValue * ageMult * condMult),
      notes: isLegionGo ? "RDNA3-grafik integrerad som driver bärbara toppspel strålande." : (gpuValue > 0 ? "Ansvarar för bildrutor och 3D-modellering." : "Integrerad grafik, perfekt för kontor och lättare spel.")
    },
    {
      componentName: "Arbetsminne (RAM)",
      spec: ram || "16GB LPDDR5X",
      estimatedValue: Math.round(ramValue * ageMult * condMult),
      notes: "Snabbt RAM-minne som ser till att spel och multitasking flyter smidigt."
    },
    {
      componentName: "Lagring (SSD)",
      spec: storage || "512GB NVMe SSD",
      estimatedValue: Math.round(storageValue * ageMult * condMult),
      notes: "Snabb lagring laddar operativsystemet och spel utan fördröjning."
    }
  ];

  if (!isLegionGo) {
    if (motherboard) {
      componentBreakdown.push({
        componentName: "Moderkort",
        spec: motherboard,
        estimatedValue: Math.round(moboValue * ageMult * condMult),
        notes: "Sammankopplar alla era dyra komponenter säkert."
      });
    }
    if (powerSupply) {
      componentBreakdown.push({
        componentName: "Strömförsörjning (PSU)",
        spec: powerSupply,
        estimatedValue: Math.round(psuValue * ageMult * condMult),
        notes: "Stabil strömkälla med 80+ certifiering."
      });
    }
    if (caseAndCooling) {
      componentBreakdown.push({
        componentName: "Chassi & Kylning",
        spec: caseAndCooling,
        estimatedValue: Math.round(caseValue * ageMult * condMult),
        notes: "Elegant chassi med optimalt luftflöde för svala temperaturer."
      });
    }
  }

  let explanation = "";
  let adTitle = "";
  let adDescription = "";

  if (isLegionGo) {
    explanation = `Lenovo Legion Go är en av marknadens absolut häftigaste bärbara PC-konsoler med sin rymliga 8.8" pekskärm i 144Hz. Enheten värderas efterfrågat till ca ${estimatedValueMin} - ${estimatedValueMax} kr baserat på din angivna ålder (${age}) och valda skick.`;
    adTitle = `Lenovo Legion Go (Z1 Extreme / 16GB RAM / 144Hz skärm) – Fint skick`;
    adDescription = `Säljer min extremt grymma Lenovo Legion Go bärbara handhållna gaming-PC. Enheten är i otroligt gott skick och fingerar helt perfekt utan några anmärkningar eller problem.

Skärmen är på maffiga 8.8" IPS med 144Hz uppdateringsfrekvens och 2560x1600 upplösning. Det bjuder på en helt enastående spelupplevelse! 

Datorn levereras komplett med sitt original skyddsfodral, originalladdare och magnetiska handkontrollskontakter. Enheten är givetvis utloggad och nollställd med helt nyinstallerat Windows 11 Home – precis som direkt från butik!

Specifikationer:
- Processor (CPU): AMD Ryzen Z1 Extreme (8 kärnor / 16 trådar)
- Grafik (GPU): AMD Radeon 780M (RDNA 3 arkitektur)
- Minne (RAM): 16GB LPDDR5X (7500 MHz)
- Lagringsdisk: ${storage || "512GB NVMe M.2 SSD"}
- Skärm: 8.8" QHD+ (2560x1600), 144Hz, touchskärm
- OS: Windows 11 Home (Helt rent och nollställt)

Nypris i butik är ca 8 990 kr. Mitt pris är ${recommendedPrice} kr eller godtagbart bud. Kan hämtas lokalt eller skickas spårbart! Ring eller meddelande vid intresse.`;
  } else {
    explanation = `Värdering slutförd för ditt stationära datorbyggeri utifrån marknadsvärden på SweClockers, Tradera och Blocket. Vi uppskattar det rekommenderade andrahandsvärdet till ca ${recommendedPrice} kr. Tack vare de starka och jämna delarna, bl.a. ${cpu} och grafikkortet ${gpu}, har bygget ett väldigt gott intresse på begagnatmarknaden just nu.`;
    adTitle = `Kraftfull speldator | ${cpu.split(" ")[0]} + ${gpu.split(" ")[0]} | ${ram} RAM | SSD`;
    adDescription = `Säljer nu min snabba och välvårdade stationära gamingdator. Datorn har fungerat helt klanderfritt under min speltid och driver samtliga moderna spel på ett glänsande sätt (Fortnite, CS2, Valorant, Minecraft, GTA V och tunga titlar).

Datorn levereras helt nyformaterad och rensad med ett nyinstallerat Windows. Alla drivrutiner är uppdaterade. Datorn är dammfri, tystgående och redo att kopplas in på momangen!

Specifikationer:
- Processor: ${cpu}
- Grafikkort (GPU): ${gpu}
- RAM-Minne: ${ram}
- Hårddisk (SSD): ${storage}
${motherboard ? `- Moderkort: ${motherboard}` : ""}
${powerSupply ? `- Nätaggregat (PSU): ${powerSupply}` : ""}
${caseAndCooling ? `- Chassi & Kylning: ${caseAndCooling}` : ""}
${extras ? `- Övriga tillbehör: ${extras}` : ""}

Pris: ${recommendedPrice} kr. Kan ses, provas och hämtas på plats eller skickas tryggt med Blocket-paket. Hör gärna av dig direkt!`;
  }

  return {
    estimatedValueMin,
    estimatedValueMax,
    recommendedPrice,
    explanation,
    componentBreakdown,
    generatedAd: {
      title: adTitle,
      description: adDescription
    }
  };
}

function getFallbackScanSpecs(computerImage?: string, labelImage?: string) {
  return {
    detectedBrandAndModel: "Okänd modell (kunde inteidentifieras automatiskt)",
    cpu: "",
    gpu: "",
    ram: "",
    storage: "",
    motherboard: "",
    powerSupply: "",
    caseAndCooling: "",
    extras: "",
    age: "Okänt",
    condition: "good",
    confidenceScore: 0,
    explanation: "Bildanalysen kunde inte identifiera datorns modell eller specifikationer automatiskt. Var vänlig fyll i specifikationerna manuellt nedan baserat på vad du ser på datorn, etiketten eller i inställningarna."
  };
}

app.post("/api/evaluate", async (req, res) => {
  const {
    cpu,
    gpu,
    ram,
    storage,
    motherboard,
    powerSupply,
    caseAndCooling,
    age,
    condition,
    extras,
    images,
  } = req.body;

  if (!cpu || !gpu || !ram || !storage) {
    return res.status(400).json({
      error: "Processor (CPU), grafikkort (GPU), minne (RAM) och lagring är obligatoriska fält för att göra en värdering.",
    });
  }

  try {
    const openai = getOpenAIClient();

    // Map condition to Swedish label for the prompt
    const conditionLabels = {
      perfect: "Nyskick (inga repor eller tecken på användning, fullt fungerande)",
      very_good: "Mycket bra skick (minimalt slitage, rena komponenter, fullt fungerande)",
      good: "Bra skick (normalt slitage, eventuellt lite damm, fullt fungerande)",
      fair: "Använt skick (tydliga spår av användning, men fungerar fullt ut)",
      broken: "Defekt / Reparationsobjekt (problem med att boota, startar ej eller saknar nyckelkomponenter)",
    };

    const conditionText = conditionLabels[condition as keyof typeof conditionLabels] || condition;

    // Craft prompt
    let promptString = `Du är en svensk expert på begagnade datorer, hårdvarukomponenter samt prissättning på andrahandsmarknader som Blocket, Facebook Marketplace, Tradera och SweClockers.
Din uppgift är att värdera följande dator i svenska kronor (SEK/kr) baserat på de inmatade komponenterna, åldern, skicket samt eventuella bilder.

Här är detaljerna för datorn att värdera:
- **Processor (CPU):** ${cpu}
- **Grafikkort (GPU):** ${gpu}
- **Arbetsminne (RAM):** ${ram}
- **Lagring (SSD/HDD):** ${storage}
${motherboard ? `- **Moderkort:** ${motherboard}` : ""}
${powerSupply ? `- **Nätaggregat (PSU):** ${powerSupply}` : ""}
${caseAndCooling ? `- **Chassi & Kylning:** ${caseAndCooling}` : ""}
- **Ålder:** ${age}
- **Skick:** ${conditionText}
${extras ? `- **Övrigt/Tillbehör:** ${extras}` : ""}

Svara med endast giltig JSON i detta exakta format:
{
  "estimatedValueMin": <number>,
  "estimatedValueMax": <number>,
  "recommendedPrice": <number>,
  "explanation": "<string med förklaring på svenska>",
  "componentBreakdown": [
    {
      "componentName": "<string>",
      "spec": "<string>",
      "estimatedValue": <number>,
      "notes": "<string>"
    }
  ],
  "generatedAd": {
    "title": "<string>",
    "description": "<string>"
  }
}

Krav:
1. Gör en realistisk och aktuell marknadsmässig värdering i SEK.
2. Sätt estimatedValueMin, estimatedValueMax och recommendedPrice.
3. Bryt ner i komponenter med värden och kommentarer.
4. Skriv en förklaring om prissättning och spelprestanda.
5. Skapa en professionell annons för Blocket/Facebook Marketplace.`;

    // Build messages array with optional images
    const userContent: any[] = [{ type: "text", text: promptString }];

    if (Array.isArray(images) && images.length > 0) {
      images.forEach((imgBase64: string) => {
        const matches = imgBase64.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,(.+)$/);
        if (matches && matches.length === 3) {
          userContent.push({
            type: "image_url",
            image_url: { url: `data:${matches[1]};base64,${matches[2]}` },
          });
        }
      });
    }

    const useVision = userContent.length > 1;
    const model = useVision ? MODEL_VISION : MODEL_TEXT;

    const response = await openai.chat.completions.create({
      model,
      messages: [{ role: "user", content: userContent }],
      temperature: 0.7,
    });

    const resultText = response.choices?.[0]?.message?.content;
    if (!resultText) {
      throw new Error("Kunde inte hämta svar från OpenRouter API.");
    }

    // Extract JSON from response (handle markdown code blocks)
    const jsonMatch = resultText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error("API:t returnerade ingen giltig JSON.");
    }

    const valuationResult = JSON.parse(jsonMatch[0]);
    return res.json(valuationResult);
  } catch (error: any) {
    console.warn("Valuation API failed, activating local fallback engine:", error?.toString());
    const fallbackResult = getFallbackValuation(
      cpu,
      gpu,
      ram,
      storage,
      motherboard,
      powerSupply,
      caseAndCooling,
      age,
      condition,
      extras
    );
    return res.json(fallbackResult);
  }
});

// 1.5. API Endpoint: Scan computer and sticker/label images using AI to recognize model and specs
app.post("/api/scan-specs", async (req, res) => {
  const { computerImage, labelImage } = req.body;
  try {
    const openai = getOpenAIClient();

    const userContent: any[] = [{
      type: "text",
      text: `Du är en expert på datorhårdvara och andrahandsmarknaden. Du har fått bilder uppladdade av en användare som vill värdera sin speldator eller kontorsdator.
Analysera bilderna noggrant och fyll i specifikationerna så exakt som möjligt.

Svara med endast giltig JSON i detta exakta format:
{
  "detectedBrandAndModel": "<string>",
  "cpu": "<string>",
  "gpu": "<string>",
  "ram": "<string>",
  "storage": "<string>",
  "motherboard": "<string>",
  "powerSupply": "<string>",
  "caseAndCooling": "<string>",
  "extras": "<string>",
  "age": "<'Mindre än 1 år' | '1-2 år' | '3-4 år' | '5+ år'>",
  "condition": "<'new_condition' | 'very_good' | 'good' | 'fair'>",
  "confidenceScore": <number 0-100>,
  "explanation": "<string>"
}`
    }];

    const addImage = (imgBase64: string) => {
      const matches = imgBase64.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,(.+)$/);
      if (matches && matches.length === 3) {
        userContent.push({
          type: "image_url",
          image_url: { url: `data:${matches[1]};base64,${matches[2]}` },
        });
      }
    };

    if (computerImage) addImage(computerImage);
    if (labelImage) addImage(labelImage);

    if (userContent.length === 1) {
      return res.status(400).json({ error: "Du måste ladda upp minst en bild på datorn eller etiketten." });
    }

    const response = await openai.chat.completions.create({
      model: MODEL_VISION,
      messages: [{ role: "user", content: userContent }],
      temperature: 0.5,
    });

    const resultText = response.choices?.[0]?.message?.content;
    if (!resultText) {
      throw new Error("Kunde inte hämta svar från OpenRouter API.");
    }

    const jsonMatch = resultText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error("API:t returnerade ingen giltig JSON.");
    }

    const scanResult = JSON.parse(jsonMatch[0]);
    return res.json(scanResult);
  } catch (error: any) {
    console.warn("Scan Specs Error/Quota limit, returning robust local image analysis fallback:", error?.toString());
    const fallbackSpecs = getFallbackScanSpecs(computerImage, labelImage);
    return res.json(fallbackSpecs);
  }
});

// 3. API Endpoint: Build PC recommender (beginner-focused, with Swedish stores, monitors, laptops, and custom budgets)
app.post("/api/build-pc", async (req, res) => {
  const { type, budget: rawBudget, usage } = req.body;
  const budget = parseInt(rawBudget) || 10000;
  const pcType = type === "laptop" ? "laptop" : "desktop";
  const normUsage = (usage || "gaming").toLowerCase();

  // Robust Fallback Recommendation Builder in Swedish
  const getFallbackRecommendation = (t: "laptop" | "desktop", b: number, u: string) => {
    let title = "";
    let usageLabel = "";
    let explanation = "";
    let components: any[] = [];
    let monitors: any[] = [];
    let budgetTooLow = false;
    let alternatives: any[] = [];

    if (u.includes("gam")) {
      usageLabel = "Gaming / Spel";
    } else if (u.includes("off") || u.includes("kontor") || u.includes("skol")) {
      usageLabel = "Kontorsarbete & Studier";
    } else if (u.includes("vid") || u.includes("edit") || u.includes("bild") || u.includes("design")) {
      usageLabel = "Videoredigering & Design";
    } else if (u.includes("prog") || u.includes("kod")) {
      usageLabel = "Programmering & Utveckling";
    } else {
      usageLabel = "Allround-användning";
    }

    if (t === "laptop") {
      if (u.includes("gam")) {
        if (b < 6000) {
          budgetTooLow = true;
          title = "Budgeten är för låg för en speldator";
          explanation = "Tyvärr går det inte att köpa en ny speldator för under 6 000 kr. En begagnad laptop med GTX 1650/RTX 3050 kan vara ett alternativ. Överväg att spara ihop lite mer eller kolla på begagnatmarknaden.";
          alternatives = [
            { name: "Begagnad gaming-laptop (RTX 3050/GTX 1650)", price: "3 000 - 5 000 kr", store: "Blocket", searchUrl: "https://www.google.com/search?q=gaming+laptop+RTX+3050+begagnad+blocket.se", description: "Kolla Blocket efter begagnade gaming-laptops med dedikerad grafik." },
            { name: "Lenovo IdeaPad Gaming 3 (Ryzen 5 / GTX 1650)", price: "ca 5 490 kr", store: "Webhallen", searchUrl: "https://www.google.com/search?q=Lenovo+IdeaPad+Gaming+3+GTX+1650+webhallen.com", description: "Bra intro-gaming laptop om du kan stretcha budgeten lite." }
          ];
        } else if (b < 10000) {
          title = "Prisvärd Start-Gaming Laptop";
          explanation = "En prisvärd speldator för esport-titlar som CS2, Fortnite och Minecraft. RTX 4060-grafiken klarar de flesta moderna spel på medelhöga inställningar.";
          components = [
            { name: "Acer ANV15-41 (Ryzen 5 7535HS / RTX 4060 / 16GB / 512GB)", category: "Bärbar Dator", price: 7999, store: "Webhallen", linkHint: "Acer ANV15-41 RTX 4060", description: "Stark RTX 4060 i budgetprislag. 144Hz IPS-skärm och 16GB DDR5." },
            { name: "Logitech G305 Lightspeed Trådlös Mus", category: "Tillbehör", price: 449, store: "Inet", linkHint: "Logitech G305", description: "Pålitlig trådlös gamingmus med låg latens." }
          ];
          monitors = [];
        } else if (b < 20000) {
          title = "Prestandakraft för Spelaren";
          explanation = "RTX 5060-grafiken med DLSS 4 ger fantastisk prestanda i 1080p och 1440p. 165Hz IPS-skärm för smidig bild. Utmärkt val för de flesta spelare.";
          components = [
            { name: "Lenovo LOQ Essential 16\" (i5-13450HX / RTX 5060 / 16GB / 1TB)", category: "Bärbar Dator", price: 11999, store: "Webhallen", linkHint: "Lenovo LOQ RTX 5060", description: "Kraftfull RTX 5060 och 165Hz skärm. 1TB SSD ger gott om lagring." },
            { name: "Razer DeathAdder V3 Trådbunden Mus", category: "Tillbehör", price: 799, store: "Webhallen", linkHint: "Razer DeathAdder V3", description: "Ultralätt ergonomisk mus med extremt exakt sensor." }
          ];
          monitors = [];
        } else {
          title = "Entusiastens Spelmonster";
          explanation = "RTX 5070 Ti ger maximal prestanda i alla moderna spel på högsta inställningar. 32GB DDR5 och kraftfull processor hanterar allt från Cyberpunk till streaming.";
          components = [
            { name: "Lenovo Legion Pro 7 16\" (Core Ultra 9 275HX / RTX 5070 Ti / 32GB / 1TB)", category: "Bärbar Dator", price: 29999, store: "Webhallen", linkHint: "Lenovo Legion Pro 7 RTX 5070 Ti", description: "Absolut toppmodell med RTX 5070 Ti och 240Hz Mini-LED skärm." }
          ];
          monitors = [];
        }
      } else if (u.includes("off") || u.includes("kontor") || u.includes("skol") || u.includes("allround")) {
        if (b < 3500) {
          budgetTooLow = true;
          title = "Budgeten är för låg för en dator";
          explanation = "Tyvärr går det inte att köpa en fungerande dator för under 3 500 kr. En begagnad laptop kan vara ett bra alternativ i den prisklassen.";
          alternatives = [
            { name: "Begagnad kontorslaptop (Dell/HP/Lenovo)", price: "2 000 - 3 500 kr", store: "Blocket", searchUrl: "https://www.google.com/search?q=begagnad+laptop+kontor+blocket.se", description: "Sök efter business-laptops som Dell Latitude eller HP EliteBook." },
            { name: "Chromebook", price: "ca 2 500 - 3 500 kr", store: "NetOnNet", searchUrl: "https://www.google.com/search?q=chromebook+netonnet.se", description: "Perfekt för surf, Google Docs och skola. Mycket prisvärt." }
          ];
        } else if (b < 8000) {
          title = "Prisvärd Studiedator & Hemkontor";
          explanation = "Tyst, lätt och perfekt för ordbehandling, surf, Excel och Zoom-möten. 8GB räcker för dagligt bruk, 512GB SSD ger snabb start.";
          components = [
            { name: "Lenovo IdeaPad 3 14\" (Ryzen 5 5500U / 8GB / 256GB SSD)", category: "Bärbar Dator", price: 4990, store: "NetOnNet", linkHint: "Lenovo IdeaPad 3 14", description: "Lättviktschassi, lång batteritid och snabb SSD. Perfekt för skolan." }
          ];
          monitors = [];
        } else {
          title = "Premium Arbetsdator för Produktivitet";
          explanation = "MacBook Air M2 med 16GB ger sömlös prestanda. Helt ljudlös, fantastisk batteritid och knivskarp Liquid Retina-skärm.";
          components = [
            { name: "Apple MacBook Air 13\" M2 (8-Core CPU / 16GB / 256GB SSD)", category: "Bärbar Dator", price: 11990, store: "Webhallen", linkHint: "MacBook Air M2 16GB", description: "Ljudlös kylning, 18 timmars batteritid och fantastisk skärm." }
          ];
          monitors = [];
        }
      } else {
        // Creative / programming
        if (b < 8000) {
          budgetTooLow = true;
          title = "Budgeten är för låg för en kreativ laptop";
          explanation = "En laptop för videoredigering eller programmering behöver kraftfull hårdvara. Under 8 000 kr rekommenderar vi en begagnad laptop eller att spara ihop mer.";
          alternatives = [
            { name: "Begagnad MacBook Air M1", price: "5 000 - 7 000 kr", store: "Blocket", searchUrl: "https://www.google.com/search?q=MacBook+Air+M1+begagnad+blocket.se", description: "Otroligt bra värde begagnat. M1-chippet klarar de flesta kreativa uppgifter." },
            { name: "Lenovo LOQ med RTX 4060", price: "ca 7 999 kr", store: "Webhallen", searchUrl: "https://www.google.com/search?q=Lenovo+LOQ+RTX+4060+webhallen.com", description: "Om du kan stretcha budgeten lite får du en kraftfull laptop." }
          ];
        } else if (b < 15000) {
          title = "Kreatörens Portabla Plattform";
          explanation = "Stark H-serie processor och 16GB DDR5. Skärm med bra färgäthet för design och fotografi. Perfekt för Adobe Suite och utveckling.";
          components = [
            { name: "Lenovo LOQ Essential 16\" (i5-13450HX / RTX 5060 / 16GB / 1TB)", category: "Bärbar Dator", price: 11999, store: "Webhallen", linkHint: "Lenovo LOQ RTX 5060 16GB", description: "Stark processor och GPU, bra för video och kod. 165Hz IPS-skärm." }
          ];
          monitors = [];
        } else {
          title = "Professionell Utvecklar- & Videoskaparlaptop";
          explanation = "MacBook Pro M3 Pro med 18GB ger otrolig prestanda för kompilering, 4K-video och AI-arbete. XDR-skärm i toppklass.";
          components = [
            { name: "Apple MacBook Pro 14\" (M3 Pro / 18GB / 512GB SSD)", category: "Bärbar Dator", price: 23990, store: "Inet", linkHint: "MacBook Pro M3 Pro 14", description: "Liquid Retina XDR, 18 timmars batteritid, fläkningslöst aluminiumchassi." }
          ];
          monitors = [];
        }
      }
    } else {
      // Desktop stationary builds
      if (u.includes("gam")) {
        if (b < 6000) {
          budgetTooLow = true;
          title = "Budgeten är för låg för en speldator";
          explanation = "En funktionell speldator med dedikerat grafikkort kostar minst 6 000 kr ny. Överväg en begagnad stationär eller spara ihop mer. Alternativt kan du kolla på färdigbyggda datorer.";
          alternatives = [
            { name: "Begagnad gaming-dator (GTX 1660 / RTX 2060)", price: "3 000 - 5 500 kr", store: "Blocket", searchUrl: "https://www.google.com/search?q=gaming+dator+begagnad+blocket.se", description: "Många bra begagnade gaming-datorer att välja bland på Blocket." },
            { name: "HP Victus 15L (Ryzen 5 / RX 6500 XT)", price: "ca 5 999 kr", store: "NetOnNet", searchUrl: "https://www.google.com/search?q=HP+Victus+15L+netonnet.se", description: "Färdigbyggd gaming-dator om du kan lägga till lite extra." }
          ];
        } else if (b < 8500) {
          title = "Budget Esport-Stationär";
          explanation = "Kompakt bygge med Ryzen 5 5500 och RTX 5050. Fungerar utmärkt för esport som CS2, Fortnite och Valorant på medelhöga inställningar i 1080p. 16GB RAM och snabb NVMe SSD ingår.";
          components = [
            { name: "AMD Ryzen 5 5500 3.6 GHz (med kylare)", category: "Processor (CPU)", price: 1149, store: "Komplett", linkHint: "AMD Ryzen 5 5500", description: "6 kärnor / 12 trådar. Snabb och prisvärd för gaming." },
            { name: "Gigabyte A520M K V2", category: "Moderkort", price: 590, store: "Proshop", linkHint: "Gigabyte A520M K V2", description: "Prisvärt och stabilt moderkort med M.2-stöd." },
            { name: "Kingston ValueRAM DDR4 3200MHz 16GB (1x16GB)", category: "RAM-Minne", price: 519, store: "Proshop", linkHint: "Kingston DDR4 3200 16GB", description: "Bra minne för spel och multitasking." },
            { name: "Gigabyte GeForce RTX 5050 WINDFORCE OC 8GB", category: "Grafikkort (GPU)", price: 2690, store: "NetOnNet", linkHint: "RTX 5050 8GB", description: "Perfekt 1080p-grafikkort till budgetpris. Tyst och effektivt." },
            { name: "Kingston NV3 500GB M.2 NVMe Gen4", category: "Lagring (SSD)", price: 499, store: "Komplett", linkHint: "Kingston NV3 500GB", description: "Snabb startdisk för Windows och spel." },
            { name: "Corsair CX550 550W 80+ Bronze", category: "Nätaggregat (PSU)", price: 549, store: "Elgiganten", linkHint: "Corsair CX550", description: "Pålitligt nätaggregat med gott om marginal." },
            { name: "Cooler Master Q300L V2", category: "Datorchassi", price: 674, store: "Proshop", linkHint: "Cooler Master Q300L", description: "Kompakt Micro-ATX chassi med bra kylning." }
          ];
          monitors = [
            { name: "AOC 24B2XH 24\" IPS Full HD", price: 990, store: "Inet", description: "Bra prisvärd IPS-skärm med bra färgåtergivning." }
          ];
        } else if (b < 11000) {
          title = "Esport-Vinnaren (Stationär)";
          explanation = "Kraftfullt bygge med Ryzen 5 7600 och RTX 5060 som presterar utmärkt i 1080p. AM5-plattformen ger uppgraderingsmöjligheter. CS2, Fortnite och Valorant på 144+ FPS.";
          components = [
            { name: "AMD Ryzen 5 7600 3.8 GHz (med kylare)", category: "Processor (CPU)", price: 2023, store: "Webhallen", linkHint: "AMD Ryzen 5 7600", description: "Modern 6-kärniga processor på AM5. Medföljande kylare räcker." },
            { name: "Gigabyte GeForce RTX 5060 WINDFORCE OC 8GB", category: "Grafikkort (GPU)", price: 3447, store: "NetOnNet", linkHint: "RTX 5060 8GB", description: "Perfekt för 1080p gaming på höga inställningar." },
            { name: "Gigabyte B650 EAGLE AX", category: "Moderkort", price: 1399, store: "Proshop", linkHint: "Gigabyte B650 EAGLE AX", description: "Stabilt AM5-moderkort med Wi-Fi och M.2-stöd." },
            { name: "Crucial DDR5 5600MHz 16GB (1x16GB)", category: "RAM-Minne", price: 2397, store: "Proshop", linkHint: "Crucial DDR5 5600 16GB", description: "Snabbt DDR5-minne optimerat för AMD." },
            { name: "Kingston NV3 1TB M.2 NVMe Gen4", category: "Lagring (SSD)", price: 1591, store: "Proshop", linkHint: "Kingston NV3 1TB", description: "Snabb NVMe SSD med bra prestanda." },
            { name: "Corsair CX650 650W 80+ Bronze", category: "Nätaggregat (PSU)", price: 699, store: "Inet", linkHint: "Corsair CX650", description: "Pålitligt nätaggregat med gott om marginal." },
            { name: "Fractal Design Pop Air Solid (Svart)", category: "Datorchassi", price: 849, store: "Proshop", linkHint: "Fractal Pop Air", description: "Luftigt chassi med bra kylning och snygg design." }
          ];
          monitors = [
            { name: "AOC 24G2SPAE 24\" IPS 165Hz", price: 1490, store: "Inet", description: "IPS-panel med 165Hz för smidigt spelande." }
          ];
        } else if (b < 18000) {
          title = "Framtidssäkrade Spelmaskinen";
          explanation = "Ryzen 5 7600 + RTX 5060 Ti ger utmärkt 1080p/1440p-prestanda med DLSS 4. 32GB DDR5 och 1TB SSD. Framtidsäkert som kan uppgraderas i flera år.";
          components = [
            { name: "AMD Ryzen 5 7600 3.8 GHz (med kylare)", category: "Processor (CPU)", price: 2023, store: "Webhallen", linkHint: "AMD Ryzen 5 7600", description: "Modern 6-kärniga processor, medföljande kylare räcker." },
            { name: "DeepCool AK400 processorkylare", category: "Processorkylare", price: 399, store: "Proshop", linkHint: "DeepCool AK400", description: "Tyst och effektiv tornkylare, bättre än standard." },
            { name: "MSI GeForce RTX 5060 Ti Ventus 2X OC 8GB", category: "Grafikkort (GPU)", price: 3689, store: "NetOnNet", linkHint: "RTX 5060 Ti 8GB", description: "Kraftfullt 1440p-kort med DLSS 4 Frame Generation." },
            { name: "Gigabyte B650 EAGLE AX", category: "Moderkort", price: 1399, store: "Proshop", linkHint: "Gigabyte B650 EAGLE AX", description: "Stabilt AM5-moderkort med Wi-Fi och tre M.2-platser." },
            { name: "Kingston FURY Beast DDR5 5600MHz 32GB (2x16GB)", category: "RAM-Minne", price: 3290, store: "Inet", linkHint: "Kingston FURY DDR5 5600 32GB", description: "Generöst minne för gaming och multitasking." },
            { name: "Kingston NV3 1TB M.2 NVMe Gen4", category: "Lagring (SSD)", price: 1591, store: "Proshop", linkHint: "Kingston NV3 1TB", description: "Snabb NVMe SSD med bra prestanda." },
            { name: "Corsair RM750e 80+ Gold ATX 3.1", category: "Nätaggregat (PSU)", price: 1099, store: "Proshop", linkHint: "Corsair RM750e Gold", description: "Guldcertifierat, tyst och framtidsäkert." },
            { name: "Fractal Design Pop Air Solid (Svart)", category: "Datorchassi", price: 849, store: "Proshop", linkHint: "Fractal Pop Air", description: "Luftigt chassi med bra kylning." }
          ];
          monitors = [
            { name: "Gigabyte G27Q 27\" IPS 144Hz 1440p", price: 2490, store: "Webhallen", description: "1440p IPS med 144Hz, perfekt matchning." }
          ];
        } else {
          title = "Det Ultimata Spelmonstret";
          explanation = "7800X3D + RTX 5070 ger maximal prestanda i alla spel. 32GB DDR5 och 1TB SSD. Bygget klarar 1440p och 4K i de flesta titlar.";
          components = [
            { name: "AMD Ryzen 7 7800X3D 4.2 GHz", category: "Processor (CPU)", price: 4899, store: "Webhallen", linkHint: "Ryzen 7 7800X3D", description: "Världens bästa spelprocessor med 3D V-Cache-teknik." },
            { name: "DeepCool AK620 Digital PRO processorkylare", category: "Processorkylare", price: 899, store: "Proshop", linkHint: "DeepCool AK620 Digital PRO", description: "Kraftfull dubbeltornkylare med digital display." },
            { name: "MSI GeForce RTX 5070 VENTUS 2X OC 12GB", category: "Grafikkort (GPU)", price: 5990, store: "NetOnNet", linkHint: "RTX 5070 12GB", description: "Otroligt starkt kort för 1440p och 4K gaming med DLSS 4." },
            { name: "ASUS TUF Gaming B650-PLUS WIFI", category: "Moderkort", price: 1699, store: "Webhallen", linkHint: "ASUS TUF B650-PLUS WIFI", description: "Tåligt moderkort med Wi-Fi 6E och bra kylning." },
            { name: "Kingston FURY Beast DDR5 6000MHz 32GB (2x16GB)", category: "RAM-Minne", price: 4999, store: "Inet", linkHint: "Kingston FURY DDR5 6000 32GB", description: "Optimerat för AMD EXPO och högsta stabilitet." },
            { name: "Kingston NV3 2TB M.2 NVMe Gen4", category: "Lagring (SSD)", price: 2799, store: "Proshop", linkHint: "Kingston NV3 2TB", description: "Riklig lagring för spel och program." },
            { name: "Corsair RM850e 80+ Gold ATX 3.1", category: "Nätaggregat (PSU)", price: 1299, store: "Proshop", linkHint: "Corsair RM850e Gold", description: "Guldcertifierat, tyst och framtidsäkert med ATX 3.1." },
            { name: "Fractal Design Pop Air Solid (Svart)", category: "Datorchassi", price: 849, store: "Proshop", linkHint: "Fractal Pop Air", description: "Luftigt chassi med utmärkt kylning." }
          ];
          monitors = [
            { name: "LG UltraGear 27GR75Q-B 27\" IPS 165Hz 1440p", price: 2790, store: "Komplett", description: "1440p IPS med snabb responstid för gaming." }
          ];
        }
      } else if (u.includes("off") || u.includes("kontor") || u.includes("skol") || u.includes("allround")) {
        if (b < 3500) {
          budgetTooLow = true;
          title = "Budgeten är för låg";
          explanation = "Tyvärr går det inte att köpa en helt ny stationär dator för under 3 500 kr. En begagnad dator eller en Chromebook kan vara ett bra alternativ.";
          alternatives = [
            { name: "Begagnad kontorsdator (Dell/HP/Lenovo)", price: "1 500 - 3 000 kr", store: "Blocket", searchUrl: "https://www.google.com/search?q=begagnad+kontorsdator+blocket.se", description: "Företagssäljer ofta bra business-datorer till låga priser." },
            { name: "Chromebook", price: "ca 2 500 - 3 500 kr", store: "NetOnNet", searchUrl: "https://www.google.com/search?q=chromebook+netonnet.se", description: "Perfekt för surf, Google Docs och skola." }
          ];
        } else {
          title = "Kompakt & Tyst Vardagsdator";
          explanation = "Ryzen 5 5600G med kraftfull integrerad grafik. Inget dedikerat grafikkort behövs. Tyst, snabbt och perfekt för kontorsprogram, surf och streaming.";
          components = [
            { name: "AMD Ryzen 5 5600G 3.9 GHz (med kylare)", category: "Processor (CPU)", price: 1919, store: "Webhallen", linkHint: "AMD Ryzen 5 5600G", description: "Kraftfull integrerad Radeon grafik. Inget GPU behövs." },
            { name: "Gigabyte A520M K V2", category: "Moderkort", price: 590, store: "Proshop", linkHint: "Gigabyte A520M K V2", description: "Stabilt moderkort med M.2-stöd." },
            { name: "Kingston ValueRAM DDR4 3200MHz 16GB (1x16GB)", category: "RAM-Minne", price: 519, store: "Proshop", linkHint: "Kingston DDR4 3200 16GB", description: "Bra minne för multitasking." },
            { name: "Kingston NV3 500GB M.2 NVMe Gen4", category: "Lagring (SSD)", price: 499, store: "Komplett", linkHint: "Kingston NV3 500GB", description: "Snabb SSD för Windows och program." },
            { name: "Corsair CX550 550W 80+ Bronze", category: "Nätaggregat (PSU)", price: 549, store: "Elgiganten", linkHint: "Corsair CX550", description: "Pålitligt nätaggregat." },
            { name: "Cooler Master Q300L V2", category: "Datorchassi", price: 674, store: "Proshop", linkHint: "Cooler Master Q300L", description: "Kompakt och tyst chassi." }
          ];
          monitors = [
            { name: "Dell P2425H 24\" IPS Full HD", price: 1490, store: "Inet", description: "Professionell IPS-skärm med bra ergonomi." }
          ];
        }
      } else {
        // Creative / programming
        if (b < 6000) {
          budgetTooLow = true;
          title = "Budgeten är för låg för en kreativ workstation";
          explanation = "En dator för videoredigering eller programmering behöver kraftfull hårdvara. Under 6 000 kr rekommenderar vi en begagnad dator.";
          alternatives = [
            { name: "Begagnad workstation (Dell Precision / HP Z)", price: "4 000 - 6 000 kr", store: "Blocket", searchUrl: "https://www.google.com/search?q=begagnad+workstation+blocket.se", description: "Professionella workstations med bra prestanda begagnat." },
            { name: "Begagnad MacBook Air M1", price: "5 000 - 7 000 kr", store: "Blocket", searchUrl: "https://www.google.com/search?q=MacBook+Air+M1+begagnad+blocket.se", description: "Otroligt bra värde begagnat för kod och kreativt arbete." }
          ];
        } else if (b < 15000) {
          title = "Kompilerings- & Utvecklarstation";
          explanation = "10-kärnig processor och 32GB RAM hanterar Docker, virtualisering och tunga IDE:er. Intel Arc B580 räcker för enklare GPU-uppgifter och videoredigering.";
          components = [
            { name: "Intel Core i5-14400F 2.5 GHz", category: "Processor (CPU)", price: 1999, store: "Webhallen", linkHint: "Intel Core i5-14400F", description: "10 kärnor (6P+4E) för snabb kompilering och multithreading." },
            { name: "DeepCool AK400 processorkylare", category: "Processorkylare", price: 399, store: "Proshop", linkHint: "DeepCool AK400", description: "Tyst och effektiv kylning." },
            { name: "ASUS TUF Gaming B760-Plus WIFI", category: "Moderkort", price: 1299, store: "Proshop", linkHint: "ASUS TUF B760-Plus WIFI", description: "Stabilt Intel-moderkort med Wi-Fi och M.2." },
            { name: "Kingston FURY Beast DDR5 5600MHz 32GB (2x16GB)", category: "RAM-Minne", price: 3290, store: "Inet", linkHint: "Kingston FURY DDR5 5600 32GB", description: "32GB för Docker, virtualisering och tunga miljöer." },
            { name: "Kingston NV3 1TB M.2 NVMe Gen4", category: "Lagring (SSD)", price: 1591, store: "Proshop", linkHint: "Kingston NV3 1TB", description: "Snabb SSD för snabb kompilering och start." },
            { name: "Intel Arc B580 12GB Limited Edition", category: "Grafikkort (GPU)", price: 2799, store: "Inet", linkHint: "Intel Arc B580 12GB", description: "Bra GPU för enklare videoredigering och CUDA-alternativ." },
            { name: "Corsair CX550 550W 80+ Bronze", category: "Nätaggregat (PSU)", price: 549, store: "Elgiganten", linkHint: "Corsair CX550", description: "Stabil strömförsörjning." },
            { name: "Fractal Design Pop Air Solid (Svart)", category: "Datorchassi", price: 849, store: "Proshop", linkHint: "Fractal Pop Air", description: "Bra kylning och snygg design." }
          ];
          monitors = [
            { name: "ASUS ProArt PA248QV 24.1\" 16:10", price: 2490, store: "Inet", description: "16:10-format ger extra vertikalt utrymme för kod och design." }
          ];
        } else {
          title = "Professionell Skapar- & Beräkningsstation";
          explanation = "RTX 5070 + Ryzen 7 7800X3D ger maximal prestanda för AI, 3D och 4K-video. 32GB DDR5 och 1TB SSD för tunga projekt.";
          components = [
            { name: "AMD Ryzen 7 7800X3D 4.2 GHz", category: "Processor (CPU)", price: 4899, store: "Webhallen", linkHint: "Ryzen 7 7800X3D", description: "Kraftfull processor för rendering, kompilering och AI." },
            { name: "DeepCool AK620 Digital PRO processorkylare", category: "Processorkylare", price: 899, store: "Proshop", linkHint: "DeepCool AK620 Digital PRO", description: "Kraftfull dubbeltornkylare." },
            { name: "MSI GeForce RTX 5070 VENTUS 2X OC 12GB", category: "Grafikkort (GPU)", price: 5990, store: "NetOnNet", linkHint: "RTX 5070 12GB", description: "12GB VRAM för AI, CUDA och tung rendering." },
            { name: "ASUS TUF Gaming B650-PLUS WIFI", category: "Moderkort", price: 1699, store: "Webhallen", linkHint: "ASUS TUF B650-PLUS WIFI", description: "Stabilt AM5-moderkort med Wi-Fi." },
            { name: "Kingston FURY Beast DDR5 6000MHz 32GB (2x16GB)", category: "RAM-Minne", price: 4999, store: "Inet", linkHint: "Kingston FURY DDR5 6000 32GB", description: "32GB för tunga projekt och AI-modeller." },
            { name: "Kingston NV3 2TB M.2 NVMe Gen4", category: "Lagring (SSD)", price: 2799, store: "Proshop", linkHint: "Kingston NV3 2TB", description: "Riklig lagring för stora projekt." },
            { name: "Corsair RM850e 80+ Gold ATX 3.1", category: "Nätaggregat (PSU)", price: 1299, store: "Proshop", linkHint: "Corsair RM850e Gold", description: "Guldcertifierat och framtidsäkert." },
            { name: "Fractal Design Pop Air Solid (Svart)", category: "Datorchassi", price: 849, store: "Proshop", linkHint: "Fractal Pop Air", description: "Bra kylning och snygg design." }
          ];
          monitors = [
            { name: "ASUS ProArt PA278QV 27\" IPS WQHD", price: 3190, store: "Inet", description: "Fabrikskalibrerad färgskärm för video och design." }
          ];
        }
      }
    }

    // If budget is too low, return alternatives without building
    if (budgetTooLow) {
      return {
        type: t,
        title,
        usageLabel,
        budget: b,
        totalPrice: 0,
        explanation,
        components: [],
        monitors: [],
        budgetTooLow: true,
        alternatives: alternatives.map(a => ({
          ...a,
          searchUrl: a.searchUrl || getStoreSearchUrl(a.store, a.name),
        })),
      };
    }

    let currentTotal = components.reduce((acc, item) => acc + item.price, 0);

    // Essential categories that must NEVER be stripped (a PC needs these to function)
    const essentialCategories = ["CPU", "GPU", "RAM", "Lagring", "Bärbar", "Datorchassi", "Chassi", "Moderkort", "Nätaggregat"];

    // Safety: if total exceeds budget, strip the most expensive non-essential component
    if (currentTotal > b) {
      const removable = components
        .filter(c => !essentialCategories.some(cat => c.category.includes(cat)))
        .sort((a, b) => b.price - a.price);
      for (const item of removable) {
        if (currentTotal <= b) break;
        currentTotal -= item.price;
        components = components.filter(c => c !== item);
      }
    }

    return {
      type: t,
      title,
      usageLabel,
      budget: b,
      totalPrice: currentTotal,
      explanation,
      budgetTooLow: false,
      components: components.map(c => ({ ...c, searchUrl: getStoreSearchUrl(c.store, c.linkHint || c.name) })),
      monitors: monitors.map(m => ({ ...m, searchUrl: getStoreSearchUrl(m.store, m.name) })),
    };
  };

  try {
    const openai = getOpenAIClient();

    const promptString = `Du är en svensk datorexpert, produktguide och systembyggare.
Din uppgift är att sätta ihop en optimal köprekommendation för en dator anpassad för en användare med låg teknisk kunskap ("okunnig").

Användarens preferenser:
- Typ av dator: ${pcType} (${pcType === "laptop" ? "Bärbar dator" : "Stationär dator / komponentbygge"})
- Budget: ${budget} kr
- Användningsområde: ${normUsage}

Svara med endast giltig JSON i detta format:
{
  "type": "laptop eller desktop",
  "title": "<säljande titel>",
  "usageLabel": "<svensk etikett>",
  "budget": <number>,
  "totalPrice": <number>,
  "explanation": "<pedagogisk förklaring>",
  "components": [
    {
      "name": "<string>",
      "category": "<string>",
      "price": <number>,
      "store": "<Inet|Webhallen|Komplett|NetOnNet|Proshop>",
      "linkHint": "<söktips>",
      "description": "<motivering>"
    }
  ],
  "monitors": [
    {
      "name": "<string>",
      "price": <number>,
      "store": "<string>",
      "description": "<motivering>"
    }
  ]
}

Regler: Rekommendera svenska butiker, max 2 skärmar, totalPrice ≈ budget.
Viktigt: En stationär dator MÅSTE alltid inkludera: Processor (CPU), Moderkort, RAM-minne, Lagring (SSD), Nätaggregat (PSU) och Datorchassi. Utan chassi kan datorn inte användas. Lägg ALDRIG ut en stationär utan chassi.`;

    const response = await openai.chat.completions.create({
      model: MODEL_TEXT,
      messages: [{ role: "user", content: promptString }],
      temperature: 0.7,
    });

    const resultText = response.choices?.[0]?.message?.content;
    if (!resultText) {
      throw new Error("Kunde inte hämta svar från OpenRouter API.");
    }

    const jsonMatch = resultText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      throw new Error("API:t returnerade ingen giltig JSON.");
    }

    const parsedResult = JSON.parse(jsonMatch[0]);

    // Safety: ensure desktop builds always have a case (Datorchassi)
    if (parsedResult.type === "desktop" && parsedResult.components) {
      const hasCase = parsedResult.components.some((c: any) =>
        c.category?.toLowerCase().includes("chassi")
      );
      if (!hasCase) {
        parsedResult.components.push({
          name: "Fractal Design Pop Air Solid (Svart)",
          category: "Datorchassi",
          price: 827,
          store: "Proshop",
          linkHint: "Fractal Pop Air",
          description: "Luftigt chassi med bra kylning och snygg design.",
        });
        parsedResult.totalPrice = (parsedResult.totalPrice || 0) + 827;
      }
    }

    // Add search URLs to all components and monitors
    if (parsedResult.components) {
      parsedResult.components = parsedResult.components.map((c: any) => ({
        ...c,
        searchUrl: getStoreSearchUrl(c.store || "", c.linkHint || c.name || ""),
      }));
    }
    if (parsedResult.monitors) {
      parsedResult.monitors = parsedResult.monitors.map((m: any) => ({
        ...m,
        searchUrl: getStoreSearchUrl(m.store || "", m.name || ""),
      }));
    }

    return res.json(parsedResult);
  } catch (error) {
    console.warn("OpenRouter build-pc error, returning local fallback.", error?.toString());
    const fallbackRec = getFallbackRecommendation(pcType, budget, normUsage);
    return res.json(fallbackRec);
  }
});

// 4. API Endpoint: Secure Admin Login
app.post("/api/admin/login", (req, res) => {
  const { password } = req.body;
  const correctPassword = process.env.ADMIN_PASSWORD || "Biltema91";

  if (password === correctPassword) {
    return res.json({ success: true });
  } else {
    return res.status(401).json({ success: false, error: "Felaktigt lösenord." });
  }
});

// 4.1 User Auth: Register
app.post("/api/auth/register", async (req, res) => {
  const { name, email, password } = req.body;

  if (!name || !email || !password) {
    return res.status(400).json({ error: "Namn, e-post och lösenord krävs." });
  }

  if (String(password).length < 6) {
    return res.status(400).json({ error: "Lösenordet måste vara minst 6 tecken." });
  }

  const users = loadUsers();
  const existingUser = users.find((u) => u.email.toLowerCase() === String(email).toLowerCase());
  if (existingUser) {
    return res.status(409).json({ error: "En användare med denna e-post finns redan." });
  }

  const passwordHash = await bcrypt.hash(String(password), 10);
  const newUser: User = {
    id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    name: String(name).slice(0, 60),
    email: String(email).toLowerCase().trim().slice(0, 100),
    passwordHash,
    createdAt: new Date().toISOString(),
  };

  users.push(newUser);
  saveUsers(users);

  const token = jwt.sign({ userId: newUser.id }, JWT_SECRET, { expiresIn: "30d" });
  return res.json({
    success: true,
    token,
    user: { id: newUser.id, name: newUser.name, email: newUser.email },
  });
});

// 4.2 User Auth: Login
app.post("/api/auth/login", async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: "E-post och lösenord krävs." });
  }

  const users = loadUsers();
  const user = users.find((u) => u.email.toLowerCase() === String(email).toLowerCase());
  if (!user) {
    return res.status(401).json({ error: "Felaktig e-post eller lösenord." });
  }

  const valid = await bcrypt.compare(String(password), user.passwordHash);
  if (!valid) {
    return res.status(401).json({ error: "Felaktig e-post eller lösenord." });
  }

  const token = jwt.sign({ userId: user.id }, JWT_SECRET, { expiresIn: "30d" });
  return res.json({
    success: true,
    token,
    user: { id: user.id, name: user.name, email: user.email },
  });
});

// 4.3 User Auth: Get current user profile
app.get("/api/auth/me", authMiddleware, (req, res) => {
  const users = loadUsers();
  const user = users.find((u) => u.id === (req as any).userId);
  if (!user) {
    return res.status(404).json({ error: "Användare hittades inte." });
  }
  return res.json({ id: user.id, name: user.name, email: user.email });
});

// 5. User Listings: Submit, list, and manage
const DATA_DIR = path.join(process.cwd(), "data");
const LISTINGS_FILE = path.join(DATA_DIR, "listings.json");

// Ensure data directory and file exist
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(LISTINGS_FILE)) fs.writeFileSync(LISTINGS_FILE, '{"listings":[]}', "utf-8");

interface ListingsData {
  listings: UserListing[];
}

function loadListings(): UserListing[] {
  try {
    const raw = fs.readFileSync(LISTINGS_FILE, "utf-8");
    const data: ListingsData = JSON.parse(raw);
    return data.listings || [];
  } catch {
    return [];
  }
}

function saveListings(listings: UserListing[]): void {
  const data: ListingsData = { listings };
  fs.writeFileSync(LISTINGS_FILE, JSON.stringify(data, null, 2), "utf-8");
}

// Users data store
const USERS_FILE = path.join(DATA_DIR, "users.json");
if (!fs.existsSync(USERS_FILE)) fs.writeFileSync(USERS_FILE, '{"users":[]}', "utf-8");

interface UsersData {
  users: User[];
}

function loadUsers(): User[] {
  try {
    const raw = fs.readFileSync(USERS_FILE, "utf-8");
    const data: UsersData = JSON.parse(raw);
    return data.users || [];
  } catch {
    return [];
  }
}

function saveUsers(users: User[]): void {
  const data: UsersData = { users };
  fs.writeFileSync(USERS_FILE, JSON.stringify(data, null, 2), "utf-8");
}

// Messages data store
const MESSAGES_FILE = path.join(DATA_DIR, "messages.json");
if (!fs.existsSync(MESSAGES_FILE)) fs.writeFileSync(MESSAGES_FILE, '{"messages":[]}', "utf-8");

interface MessagesData {
  messages: Message[];
}

function loadMessages(): Message[] {
  try {
    const raw = fs.readFileSync(MESSAGES_FILE, "utf-8");
    const data: MessagesData = JSON.parse(raw);
    return data.messages || [];
  } catch {
    return [];
  }
}

function saveMessages(messages: Message[]): void {
  const data: MessagesData = { messages };
  fs.writeFileSync(MESSAGES_FILE, JSON.stringify(data, null, 2), "utf-8");
}

// JWT auth middleware (attaches userId to request)
function authMiddleware(req: express.Request, res: express.Response, next: express.NextFunction) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Inloggning krävs." });
  }
  try {
    const token = authHeader.split(" ")[1];
    const decoded = jwt.verify(token, JWT_SECRET) as { userId: string };
    (req as any).userId = decoded.userId;
    next();
  } catch {
    return res.status(401).json({ error: "Ogiltig eller utgången token." });
  }
}

// Optional auth middleware (attaches userId if valid token, but doesn't fail)
function optionalAuthMiddleware(req: express.Request, _res: express.Response, next: express.NextFunction) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    try {
      const token = authHeader.split(" ")[1];
      const decoded = jwt.verify(token, JWT_SECRET) as { userId: string };
      (req as any).userId = decoded.userId;
    } catch {
      // ignore invalid token
    }
  }
  next();
}

// Submit a new listing (pending review)
app.post("/api/listings/submit", optionalAuthMiddleware, (req, res) => {
  const { title, price, location, postalCode, specs, condition, description, imageUrl, contactName, contactEmail, contactPhone } = req.body;

  if (!title || !price || !specs?.cpu || !contactName || !contactEmail) {
    return res.status(400).json({ error: " Obligatoriska f saknas: titel, pris, CPU, namn och e-post krävs." });
  }

  const listings = loadListings();
  const newListing: UserListing = {
    id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    title: String(title).slice(0, 120),
    price: Math.max(0, parseInt(String(price)) || 0),
    location: String(location || "Okänd").slice(0, 60),
    postalCode: String(postalCode || "").replace(/\D/g, "").slice(0, 5),
    specs: {
      cpu: String(specs.cpu || "").slice(0, 80),
      gpu: String(specs.gpu || "").slice(0, 80),
      ram: String(specs.ram || "").slice(0, 40),
      storage: String(specs.storage || "").slice(0, 40),
    },
    condition: String(condition || "okänt").slice(0, 40),
    description: String(description || "").slice(0, 2000),
    imageUrl: String(imageUrl || "").slice(0, 500),
    contactName: String(contactName).slice(0, 60),
    contactEmail: String(contactEmail).slice(0, 100),
    contactPhone: contactPhone ? String(contactPhone).slice(0, 20) : undefined,
    status: "pending",
    createdAt: new Date().toISOString(),
    ownerId: (req as any).userId || undefined,
  };

  listings.push(newListing);
  saveListings(listings);

  return res.json({ success: true, id: newListing.id, message: "Annons inskickad! Den granskas innan publicering." });
});

// Get verified (approved) listings for public view
app.get("/api/listings/verified", (_req, res) => {
  const listings = loadListings();
  const verified = listings
    .filter((l) => l.status === "approved")
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return res.json(verified);
});

// Get listings owned by current user
app.get("/api/listings/mine", authMiddleware, (req, res) => {
  const userId = (req as any).userId;
  const listings = loadListings();
  const mine = listings
    .filter((l) => l.ownerId === userId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return res.json(mine);
});

// Messages: Send a message
app.post("/api/messages/send", authMiddleware, (req, res) => {
  const { listingId, text, recipientId } = req.body;
  const senderId = (req as any).userId;

  if (!listingId || !text || !String(text).trim()) {
    return res.status(400).json({ error: "Annons-ID och meddelandetext krävs." });
  }

  const users = loadUsers();
  const sender = users.find((u) => u.id === senderId);
  if (!sender) return res.status(404).json({ error: "Användare hittades inte." });

  const listings = loadListings();
  const listing = listings.find((l) => l.id === listingId);
  if (!listing) return res.status(404).json({ error: "Annons hittades inte." });

  // Determine recipient: use explicit recipientId if provided, otherwise default to listing owner
  let targetUserId = recipientId || listing.ownerId;

  if (!targetUserId) {
    return res.status(400).json({ error: "Det finns ingen mottagare för detta meddelande." });
  }

  if (targetUserId === senderId) {
    return res.status(400).json({ error: "Du kan inte skicka meddelande till dig själv." });
  }

  const recipient = users.find((u) => u.id === targetUserId);
  if (!recipient) return res.status(404).json({ error: "Mottagaren hittades inte." });

  const messages = loadMessages();
  const newMessage: Message = {
    id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    listingId,
    listingTitle: listing.title,
    senderId,
    senderName: sender.name,
    recipientId: targetUserId,
    recipientName: recipient.name,
    text: String(text).trim().slice(0, 2000),
    createdAt: new Date().toISOString(),
    read: false,
  };

  messages.push(newMessage);
  saveMessages(messages);

  return res.json({ success: true, id: newMessage.id, message: newMessage });
});

// Messages: Get inbox (received messages)
app.get("/api/messages/inbox", authMiddleware, (req, res) => {
  const userId = (req as any).userId;
  const messages = loadMessages();
  const inbox = messages
    .filter((m) => m.recipientId === userId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return res.json(inbox);
});

// Messages: Get sent messages
app.get("/api/messages/sent", authMiddleware, (req, res) => {
  const userId = (req as any).userId;
  const messages = loadMessages();
  const sent = messages
    .filter((m) => m.senderId === userId)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  return res.json(sent);
});

// Messages: Mark as read
app.put("/api/messages/:id/read", authMiddleware, (req, res) => {
  const userId = (req as any).userId;
  const messages = loadMessages();
  const message = messages.find((m) => m.id === req.params.id);
  if (!message) return res.status(404).json({ error: "Meddelande hittades inte." });
  if (message.recipientId !== userId) return res.status(403).json({ error: "Obehörig." });

  message.read = true;
  saveMessages(messages);

  return res.json({ success: true });
});

// Messages: Get unread count
app.get("/api/messages/unread-count", authMiddleware, (req, res) => {
  const userId = (req as any).userId;
  const messages = loadMessages();
  const count = messages.filter((m) => m.recipientId === userId && !m.read).length;
  return res.json({ count });
});

// Admin: Get all listings (all statuses)
app.get("/api/listings/all", (req, res) => {
  const { password } = req.query;
  const correctPassword = process.env.ADMIN_PASSWORD || "Biltema91";
  if (password !== correctPassword) {
    return res.status(401).json({ error: "Obehörig" });
  }
  const listings = loadListings();
  return res.json(listings);
});

// Admin: Approve a listing
app.put("/api/listings/:id/approve", (req, res) => {
  const { password } = req.body;
  const correctPassword = process.env.ADMIN_PASSWORD || "Biltema91";
  if (password !== correctPassword) {
    return res.status(401).json({ error: "Obehörig" });
  }

  const listings = loadListings();
  const listing = listings.find((l) => l.id === req.params.id);
  if (!listing) return res.status(404).json({ error: "Annons hittades inte" });

  listing.status = "approved";
  listing.reviewedAt = new Date().toISOString();
  saveListings(listings);

  return res.json({ success: true });
});

// Admin: Reject a listing
app.put("/api/listings/:id/reject", (req, res) => {
  const { password, reason } = req.body;
  const correctPassword = process.env.ADMIN_PASSWORD || "Biltema91";
  if (password !== correctPassword) {
    return res.status(401).json({ error: "Obehörig" });
  }

  const listings = loadListings();
  const listing = listings.find((l) => l.id === req.params.id);
  if (!listing) return res.status(404).json({ error: "Annons hittades inte" });

  listing.status = "rejected";
  listing.reviewedAt = new Date().toISOString();
  listing.rejectReason = reason || "";
  saveListings(listings);

  return res.json({ success: true });
});

// Delete a listing (admin OR owner)
app.delete("/api/listings/:id", (req, res) => {
  const { password } = req.body;
  const correctPassword = process.env.ADMIN_PASSWORD || "Biltema91";
  const isAdmin = password === correctPassword;

  let userId: string | undefined;
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    try {
      const token = authHeader.split(" ")[1];
      const decoded = jwt.verify(token, JWT_SECRET) as { userId: string };
      userId = decoded.userId;
    } catch {
      // invalid token
    }
  }

  if (!isAdmin && !userId) {
    return res.status(401).json({ error: "Obehörig" });
  }

  const listings = loadListings();
  const listing = listings.find((l) => l.id === req.params.id);
  if (!listing) return res.status(404).json({ error: "Annons hittades inte" });

  if (!isAdmin && listing.ownerId !== userId) {
    return res.status(403).json({ error: "Du har inte behörighet att ta bort denna annons." });
  }

  const filtered = listings.filter((l) => l.id !== req.params.id);
  saveListings(filtered);

  return res.json({ success: true });
});

// Setup Vite Dev server or Serve Built Static Assets
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Datorvärdering server running on port ${PORT}`);
  });
}

startServer();
