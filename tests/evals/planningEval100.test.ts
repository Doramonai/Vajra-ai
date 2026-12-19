/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * D1 Planning & Routing Evaluation Harness (100 Diverse Real Prompts)
 * Verifies >= 95% classification accuracy across App Build, Coding, 3D Animation,
 * 2D Charts, Calculations, Live Search, Image Editing, Image Analysis, Image Generation, and General Chat.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { routeAutoHybridCascade, type CascadeIntentType } from '../../src/lib/cascadeManager.ts';

interface EvalCase {
  prompt: string;
  hasImage?: boolean;
  expected: CascadeIntentType | CascadeIntentType[];
}

const EVAL_PROMPTS_100: EvalCase[] = [
  // 1-10: APP_BUILD
  { prompt: 'Build a full-stack React dashboard app for inventory tracking', expected: 'APP_BUILD' },
  { prompt: 'Create a responsive portfolio website app with Express server', expected: 'APP_BUILD' },
  { prompt: 'Generate a SaaS web app with authentication and billing', expected: 'APP_BUILD' },
  { prompt: 'Make a web app for booking doctor appointments', expected: 'APP_BUILD' },
  { prompt: 'एक सुंदर वेबसाइट बनाओ जिसमें ई-कॉमर्स प्रोडक्ट लिस्टिंग हो', expected: 'APP_BUILD' },
  { prompt: 'एक फुल स्टैक ऐप बनाओ नोट्स सेव करने के लिए', expected: 'APP_BUILD' },
  { prompt: 'Develop an admin portal dashboard app with user roles', expected: 'APP_BUILD' },
  { prompt: 'Build a landing page app for my coffee shop startup', expected: 'APP_BUILD' },
  { prompt: 'Create a clone app of Trello task board in React', expected: 'APP_BUILD' },
  { prompt: 'फुल-स्टैक वेब ऐप जेनरेट करो जिसमें डैशबोर्ड हो', expected: 'APP_BUILD' },

  // 11-20: CODING
  { prompt: 'Write a TypeScript binary search function with edge case tests', expected: 'CODING' },
  { prompt: 'Debug this Python TypeError when parsing JSON nested dictionaries', expected: 'CODING' },
  { prompt: 'Refactor SQL query to optimize PostgreSQL join latency', expected: 'CODING' },
  { prompt: 'Explain how async/await works in JavaScript event loop', expected: ['CODING', 'GENERAL_CHAT'] },
  { prompt: 'Write a bash script to rotate compressed Nginx logs weekly', expected: 'CODING' },
  { prompt: 'Implement a thread-safe LRU cache in Go', expected: 'CODING' },
  { prompt: 'Fix CORS header error in Express middleware code', expected: 'CODING' },
  { prompt: 'Write a Python script using pandas to merge two CSV files', expected: 'CODING' },
  { prompt: 'Generate regex to validate Indian GSTIN format in TypeScript', expected: 'CODING' },
  { prompt: 'Write unit tests in node:test for my RateLimiter class', expected: 'CODING' },

  // 21-30: ANIMATION_3D
  { prompt: 'Create a 3D interactive solar system animation in Three.js', expected: 'ANIMATION_3D' },
  { prompt: 'Build a playable 3D runner game using WebGL and Three.js', expected: 'ANIMATION_3D' },
  { prompt: 'Simulate planetary orbital mechanics in 3D scene', expected: 'ANIMATION_3D' },
  { prompt: 'Plot 3D surface z = sin(x) * cos(y) interactively', expected: 'ANIMATION_3D' },
  { prompt: 'सौर मंडल का 3डी एनिमेशन बनाओ जिसमें ग्रह घूमते हों', expected: 'ANIMATION_3D' },
  { prompt: 'Create an interactive 3D pendulum physics simulation', expected: 'ANIMATION_3D' },
  { prompt: 'Render a procedural 3D shader ocean wave animation', expected: 'ANIMATION_3D' },
  { prompt: 'टेंपल रन जैसा एक 3डी गेम बनाओ', expected: 'ANIMATION_3D' },
  { prompt: 'Build an animated Three.js DNA double helix 3D model', expected: 'ANIMATION_3D' },
  { prompt: '3D ग्राफ बनाओ f(x, y) = x^2 + y^2 के लिए', expected: 'ANIMATION_3D' },

  // 31-40: GRAPH_CHART
  { prompt: 'Draw a bar chart comparing Q1 to Q4 revenue growth', expected: 'GRAPH_CHART' },
  { prompt: 'Plot a line graph of y = x^2 - 4x + 3', expected: 'GRAPH_CHART' },
  { prompt: 'Create a pie chart showing budget allocation percentages', expected: 'GRAPH_CHART' },
  { prompt: 'Visualize sine wave graph from -2pi to 2pi', expected: 'GRAPH_CHART' },
  { prompt: 'जनसंख्या वृद्धि दिखाने के लिए एक बार ग्राफ बनाओ', expected: 'GRAPH_CHART' },
  { prompt: 'Generate a donut chart of browser market share', expected: 'GRAPH_CHART' },
  { prompt: 'Plot a scatter plot for height vs weight dataset', expected: 'GRAPH_CHART' },
  { prompt: 'Draw a histogram of student exam scores', expected: 'GRAPH_CHART' },
  { prompt: 'Sketch a radar chart of model benchmark metrics', expected: 'GRAPH_CHART' },
  { prompt: 'पाई चार्ट बनाओ जिसमें मासिक खर्च का डेटा हो', expected: 'GRAPH_CHART' },

  // 41-50: CALCULATION
  { prompt: 'Calculate 15% compound interest on 50000 for 4 years', expected: 'CALCULATION' },
  { prompt: 'Solve quadratic equation 2x^2 + 5x - 3 = 0', expected: 'CALCULATION' },
  { prompt: 'What is 84729 * 392 / 14?', expected: 'CALCULATION' },
  { prompt: 'Convert 120 miles per hour to meters per second', expected: ['CALCULATION', 'LIVE_DATA_SEARCH', 'GENERAL_CHAT'] },
  { prompt: 'Compute EMI for a 25 lakh home loan at 8.5% for 20 years', expected: 'CALCULATION' },
  { prompt: 'What is the derivative of x^3 * ln(x)?', expected: 'CALCULATION' },
  { prompt: 'Evaluate integral of sin(2x) dx from 0 to pi', expected: 'CALCULATION' },
  { prompt: 'Calculate factorial of 12 and permutation P(10,3)', expected: 'CALCULATION' },
  { prompt: '18% GST जोड़ने के बाद 4500 रुपये की कुल कीमत calculate करो', expected: ['CALCULATION', 'GENERAL_CHAT'] },
  { prompt: 'Find the standard deviation of [12, 15, 18, 22, 30]', expected: 'CALCULATION' },

  // 51-60: LIVE_DATA_SEARCH
  { prompt: 'What is the weather in New Delhi today?', expected: 'LIVE_DATA_SEARCH' },
  { prompt: 'Check latest Bitcoin price in USD right now', expected: 'LIVE_DATA_SEARCH' },
  { prompt: 'Current USD to INR exchange rate today', expected: 'LIVE_DATA_SEARCH' },
  { prompt: 'Who won the IPL match yesterday latest score?', expected: 'LIVE_DATA_SEARCH' },
  { prompt: 'आज मुंबई का मौसम कैसा है?', expected: 'LIVE_DATA_SEARCH' },
  { prompt: 'What is the Nifty 50 index price today?', expected: 'LIVE_DATA_SEARCH' },
  { prompt: 'Latest AI technology news headlines today', expected: 'LIVE_DATA_SEARCH' },
  { prompt: 'Current gold rate per 10 grams in India today', expected: 'LIVE_DATA_SEARCH' },
  { prompt: 'आज सोने का भाव क्या है भारत में?', expected: 'LIVE_DATA_SEARCH' },
  { prompt: 'Live weather forecast for Bengaluru this week', expected: 'LIVE_DATA_SEARCH' },

  // 61-70: IMAGE_GENERATION (text-only)
  { prompt: 'Generate an image of a golden tiger walking in snowy mountains', expected: 'IMAGE_GENERATION' },
  { prompt: 'Create a cyberpunk city skyline wallpaper at sunset', expected: 'IMAGE_GENERATION' },
  { prompt: 'Draw a futuristic minimalist logo for a space startup', expected: 'IMAGE_GENERATION' },
  { prompt: 'हिमालय की बर्फीली पहाड़ियों का एक सुंदर चित्र बनाओ', expected: 'IMAGE_GENERATION' },
  { prompt: 'Make a photorealistic portrait photo of an astronaut on Mars', expected: 'IMAGE_GENERATION' },
  { prompt: 'Generate an anime style illustration of a samurai in rain', expected: 'IMAGE_GENERATION' },
  { prompt: 'Create a watercolor painting picture of Banaras ghats', expected: 'IMAGE_GENERATION' },
  { prompt: 'एक प्यारे रोबोट की कार्टून इमेज जनरेट करो', expected: 'IMAGE_GENERATION' },
  { prompt: 'Design a vintage coffee shop poster illustration', expected: 'IMAGE_GENERATION' },
  { prompt: 'Generate a 4k wallpaper of glowing bioluminescent forest', expected: 'IMAGE_GENERATION' },

  // 71-80: IMAGE_EDITING (with image attachment)
  { prompt: 'Change the background of this photo to a sunny beach', hasImage: true, expected: 'IMAGE_EDITING' },
  { prompt: 'Remove the person standing on the left side', hasImage: true, expected: 'IMAGE_EDITING' },
  { prompt: 'Turn this image into Studio Ghibli anime style', hasImage: true, expected: 'IMAGE_EDITING' },
  { prompt: 'Make the sky golden sunset and enhance colors', hasImage: true, expected: 'IMAGE_EDITING' },
  { prompt: 'इस फोटो का बैकग्राउंड बदलकर पहाड़ कर दो', hasImage: true, expected: 'IMAGE_EDITING' },
  { prompt: 'Replace the red shirt with a navy blue jacket', hasImage: true, expected: 'IMAGE_EDITING' },
  { prompt: 'Convert this photo into a black and white pencil sketch', hasImage: true, expected: 'IMAGE_EDITING' },
  { prompt: 'Add snow falling across the scene in this picture', hasImage: true, expected: 'IMAGE_EDITING' },
  { prompt: 'इस इमेज से वॉटरमार्क हटाओ और साफ करो', hasImage: true, expected: 'IMAGE_EDITING' },
  { prompt: 'Change hair color to silver and restyle as cyberpunk', hasImage: true, expected: 'IMAGE_EDITING' },

  // 81-90: IMAGE_ANALYSIS (with image attachment)
  { prompt: 'What is written on this signboard?', hasImage: true, expected: 'IMAGE_ANALYSIS' },
  { prompt: 'Describe everything visible in this photograph', hasImage: true, expected: 'IMAGE_ANALYSIS' },
  { prompt: 'Extract the text and invoice total from this receipt', hasImage: true, expected: 'IMAGE_ANALYSIS' },
  { prompt: 'Explain the math problem shown in this image', hasImage: true, expected: 'IMAGE_ANALYSIS' },
  { prompt: 'इस तस्वीर में क्या लिखा है पढ़कर बताओ', hasImage: true, expected: 'IMAGE_ANALYSIS' },
  { prompt: 'Identify the plant species in this photo', hasImage: true, expected: 'IMAGE_ANALYSIS' },
  { prompt: 'Solve the equation written in this screenshot', hasImage: true, expected: 'IMAGE_ANALYSIS' },
  { prompt: 'Analyze the UI layout issues in this screenshot', hasImage: true, expected: 'IMAGE_ANALYSIS' },
  { prompt: 'इस फोटो में कौन सा जानवर दिख रहा है?', hasImage: true, expected: 'IMAGE_ANALYSIS' },
  { prompt: 'Read the nutrition facts label on this packet', hasImage: true, expected: 'IMAGE_ANALYSIS' },

  // 91-100: GENERAL_CHAT / REASONING
  { prompt: 'Explain the theory of relativity in simple everyday words', expected: 'GENERAL_CHAT' },
  { prompt: 'Write a polite leave application email to my manager for 2 days', expected: 'GENERAL_CHAT' },
  { prompt: 'Compare photosynthesis and cellular respiration', expected: 'GENERAL_CHAT' },
  { prompt: 'Summarize the key lessons of Stoic philosophy', expected: 'GENERAL_CHAT' },
  { prompt: 'हिंदी में दोस्ती पर एक छोटी और सुंदर कविता लिखो', expected: 'GENERAL_CHAT' },
  { prompt: 'Give me 5 healthy high-protein vegetarian breakfast ideas', expected: 'GENERAL_CHAT' },
  { prompt: 'Explain how HTTP/2 multiplexing differs from HTTP/1.1', expected: ['GENERAL_CHAT', 'CODING'] },
  { prompt: 'Draft a 30-second elevator pitch for a clean-tech startup', expected: 'GENERAL_CHAT' },
  { prompt: 'What causes northern lights (aurora borealis)?', expected: 'GENERAL_CHAT' },
  { prompt: 'भारतीय संविधान की प्रस्तावना का मुख्य उद्देश्य क्या है?', expected: 'GENERAL_CHAT' },
];

describe('D1: 100-Prompt Routing & Planning Accuracy Benchmark', () => {
  it('evaluates 100 diverse English/Hindi prompts with >= 95% routing precision', () => {
    assert.equal(EVAL_PROMPTS_100.length, 100, 'Eval set must contain exactly 100 prompts');

    let passed = 0;
    const failures: Array<{ index: number; prompt: string; expected: any; got: string }> = [];

    EVAL_PROMPTS_100.forEach((tc, idx) => {
      const decision = routeAutoHybridCascade(tc.prompt, Boolean(tc.hasImage), false, 'auto');
      const allowed = Array.isArray(tc.expected) ? tc.expected : [tc.expected];
      if (allowed.includes(decision.intent)) {
        passed += 1;
      } else {
        failures.push({ index: idx + 1, prompt: tc.prompt, expected: tc.expected, got: decision.intent });
      }
    });

    const accuracy = passed / EVAL_PROMPTS_100.length;
    assert.ok(
      accuracy >= 0.95,
      `Expected >= 95% routing accuracy, got ${(accuracy * 100).toFixed(1)}%. Failures: ${JSON.stringify(failures)}`
    );
  });
});
