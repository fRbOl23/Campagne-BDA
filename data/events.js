// The events, by family: each family is shown on its own wallpaper (out of
// the paper), its events in date order; the families come in the order of
// their first event. Edit freely: keep the quotes and commas as they are
// (it's JSON), then reload the page.
//
// Families:
//   title      shown over the wallpaper
//   wallpaper  made by tools/event_images.py from sources/wallpaper/
//   focus      the point of the wallpaper to keep in view when the screen
//              crops it (narrow screens): "x% y%"
window.CAMPAIGN_EVENT_FAMILIES = {
  "campagne": { "title": "La campagne", "wallpaper": "images/events/campagne.webp", "focus": "45% 40%" },
  "grande-activite": { "title": "La Grande Activité", "wallpaper": "images/events/grande-activite.webp", "focus": "35% 50%" },
  "repas": { "title": "À table", "wallpaper": "images/events/repas.webp", "focus": "50% 50%" },
  "petite-activite": { "title": "La Petite Activité", "wallpaper": "images/events/petite-activite.webp", "focus": "45% 60%" }
};

// Events:
//   date    "DD/MM/YYYY", or a span: "DD-DD/MM/YYYY"
//   family  one of the families above (events without one go last, on paper)
//   description  line breaks ("\n") are kept
//   hotlines     optional: { "services": [names...], "phones": [numbers...] }
//                every service is reachable on every number; each number is
//                shown as a button that calls it
window.CAMPAIGN_EVENTS = [
  { "id": "1", "title": "Lancement des campagnes", "date": "06/12/2026", "location": "Fosse Cauchy", "description": "", "family": "campagne" },
  { "id": "9", "title": "Amphi de présentation", "date": "06/12/2026", "location": "Salle Polyvalente", "description": "", "family": "campagne" },
  { "id": "2", "title": "Hotlines", "date": "06-07/12/2026", "location": "", "description": "", "family": "campagne",
    "hotlines": {
      "services": ["À votre service", "Les Bugnes d'Arlo", "Les Tours d'Arlo"],
      "phones": ["07 50 05 96 80", "06 13 97 42 40"]
    } },
  { "id": "3", "title": "Grande Activité", "date": "07/12/2026", "location": "Fosse Cauchy", "description": "Au programme :\n Décoration de masques, avec défilé à la fin, concours de dessin (+prix), buffet, ateliers marionnettes", "family": "grande-activite" },
  { "id": "7", "title": "Petit-Déjeuner", "date": "08/12/2026", "location": "", "description": "Tartines festives", "family": "repas" },
  { "id": "4", "title": "Petite Activité", "date": "08/12/2026", "location": "Fosse Cauchy", "description": "Origamis, atelier de dessin", "family": "petite-activite" },
  { "id": "8", "title": "Dîner", "date": "08/12/2026", "location": "", "description": "Salade de riz onctueuse", "family": "repas" },
  { "id": "10", "title": "Elections", "date": "10-11/12/2026", "location": "", "description": "", "family": "campagne" }
];
