"use strict";

window.StreamClient = window.StreamClient || {};
Object.assign(window.StreamClient, (() => {
  const colors = {
    red: ["#f43f5e", "#ffffff"], blue: ["#38bdf8", "#082f49"],
    black: ["#111827", "#ffffff"], white: ["#ffffff", "#111827"],
    green: ["#22c55e", "#052e16"], orange: ["#fb923c", "#431407"],
  };
  function cleanText(value) {
    return value === null || value === undefined ? "" : String(value).trim();
  }
  function teamName(teams, side, mode) {
    const abbr = cleanText(teams?.[`${side}_abbr`]);
    const full = cleanText(teams?.[`${side}_name`]);
    return (mode === "full" ? full || abbr : abbr || full) || side.toUpperCase();
  }
  function setTeamColors(params) {
    for (const [side, fallback] of [["home", "white"], ["away", "black"]]) {
      const name = (params.get(`${side}_color`) || fallback).trim().toLowerCase();
      const known = Object.prototype.hasOwnProperty.call(colors, name);
      const color = colors[known ? name : fallback];
      if (!known) console.warn(`Unknown ${side} color: ${name}; using ${fallback}`);
      document.documentElement.style.setProperty(`--${side}-color`, color[0]);
      document.documentElement.style.setProperty(`--${side}-text`, color[1]);
      document.documentElement.classList.toggle(`${side}-black`, (known ? name : fallback) === "black");
    }
  }
  return { cleanText, teamName, setTeamColors };
})());
