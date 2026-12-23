"use client";

import Image from "next/image";
import { useState } from "react";

const examples = [
  {
    name: "Landscape",
    file: "coast",
    alt: "A cliffside path leading to a lighthouse above the sea",
    question: "Where does this trail lead?",
    answer:
      "It follows the rocky headland toward the lighthouse, with the sea below on the right.",
  },
  {
    name: "Architecture",
    file: "arches",
    alt: "A cream stone facade with tall repeated arches",
    question: "What gives this facade its rhythm?",
    answer:
      "The tall arches repeat across the facade. The sunlit stone and recessed shadows make that pattern easy to see.",
  },
  {
    name: "Everyday object",
    file: "mug",
    alt: "A cobalt ceramic mug on a round cork coaster",
    question: "What materials can you identify here?",
    answer:
      "The blue mug appears to be glazed ceramic. Its matte, textured coaster looks like cork.",
  },
] as const;

export function ImageDemo() {
  const [selected, select] = useState<(typeof examples)[number]>(examples[0]);
  return (
    <div className="landing-image-examples">
      <fieldset className="landing-example-options">
        <legend className="sr-only">Example image category</legend>
        {examples.map((example) => (
          <label key={example.file}>
            <input
              type="radio"
              name="landing-image-example"
              checked={selected === example}
              onChange={() => select(example)}
            />
            {example.name}
          </label>
        ))}
      </fieldset>
      <figure className="landing-image-demo">
        <Image
          key={selected.file}
          src={`/landing/${selected.file}.webp`}
          alt={selected.alt}
          width={640}
          height={480}
          sizes="(max-width: 650px) 85vw, 340px"
        />
        <div className="landing-image-messages" aria-live="polite">
          <p>{selected.question}</p>
          <div>
            <strong>ELFI CHAT</strong>
            <p>{selected.answer}</p>
          </div>
        </div>
        <figcaption>Illustrative conversation · Flash Lite</figcaption>
      </figure>
    </div>
  );
}
