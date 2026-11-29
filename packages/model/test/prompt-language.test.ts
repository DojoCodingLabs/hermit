import { expect, test } from "vitest";
import { userLanguage } from "../src/prompt.ts";

test("short everyday phrases are detected in both languages", () => {
  for (const t of ["pon un recordatorio", "agenda una reunión", "mándale un mensaje", "llama a mi mamá", "buenos días", "olvida mi placa", "busca en internet vuelos a Lima", "horario de museos"]) {
    expect(userLanguage(t), t).toBe("Spanish (Latin America)");
  }
  for (const t of ["remind me later", "set up a meeting", "send a message", "call my mom", "good morning", "forget the gate code", "erase what I told you"]) {
    expect(userLanguage(t), t).toBe("English");
  }
  expect(userLanguage("ok")).toBeUndefined();
});

test("URLs do not decide language and common English/Spanish requests are detected outside links", () => {
  for (const t of [
    "read https://recipes.example/soup and summarize it",
    "summarize https://recipes.example/soup for me",
    "check www.recipes.example/soup please",
    "open https://site.example/hola/café",
    "resume my music",
  ]) {
    expect(userLanguage(t), t).toBe("English");
  }
  for (const t of [
    "léeme https://noticias.example/hoy",
    "resume esta página: https://recetas.example/sopa",
    "resume esta pagina: https://recetas.example/sopa",
    "lee https://site.example/read-and-summarize",
  ]) {
    expect(userLanguage(t), t).toBe("Spanish (Latin America)");
  }
  for (const t of [
    "https://recipes.example/soup",
    "www.recipes.example/noticias",
  ]) {
    expect(userLanguage(t), t).toBeUndefined();
  }
});
