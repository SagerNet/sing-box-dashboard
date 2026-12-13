import fs from "node:fs";

const localesDir = new URL("../src/app/locales/", import.meta.url);
const { default: en } = await import(new URL("en.ts", localesDir));
const placeholders = (text) => [...text.matchAll(/\{\w+\}/g)].map((match) => match[0]).sort().join(" ");
const problems = [];

const { LANGUAGES } = await import(new URL("../src/app/translations.ts", import.meta.url));
for (const { value } of LANGUAGES) {
  if (!fs.existsSync(new URL(`${value}.ts`, localesDir))) {
    problems.push(`${value}: missing dictionary`);
  }
}

for (const file of fs.readdirSync(localesDir).sort()) {
  const language = file.replace(/\.ts$/, "");
  if (language === "en") {
    continue;
  }
  const { default: dictionary } = await import(new URL(file, localesDir));
  const rules = new Intl.PluralRules(language);
  const categories = Array.from({ length: 200 }, (_, count) => rules.select(count));
  for (const key of Object.keys(dictionary)) {
    if (!Object.hasOwn(en, key)) {
      problems.push(`${language}: unexpected key ${JSON.stringify(key)}`);
    }
  }
  for (const [key, source] of Object.entries(en)) {
    const entry = dictionary[key];
    if (entry === undefined) {
      problems.push(`${language}: missing key ${JSON.stringify(key)}`);
      continue;
    }
    const expected = placeholders(typeof source === "string" ? source : source.other);
    const forms = typeof entry === "string" ? { other: entry } : entry;
    for (const [category, text] of Object.entries(forms)) {
      if (!text.trim()) {
        problems.push(`${language}: empty ${category} in ${JSON.stringify(key)}`);
        continue;
      }
      const implicitCount =
        category !== "other" &&
        !text.includes("{count}") &&
        categories.filter((name) => name === category).length === 1;
      const actual = placeholders(implicitCount ? text + "{count}" : text);
      if (actual !== expected) {
        problems.push(`${language}: placeholders differ in ${JSON.stringify(key)}: ${JSON.stringify(text)}`);
      }
    }
    if (typeof entry !== "string") {
      for (const category of new Set([...categories, "other"])) {
        if (!(category in entry)) {
          problems.push(`${language}: missing plural category ${category} in ${JSON.stringify(key)}`);
        }
      }
    }
  }
}

for (const problem of problems) {
  console.error(problem);
}
process.exitCode = problems.length > 0 ? 1 : 0;
