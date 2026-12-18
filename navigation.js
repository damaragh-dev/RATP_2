// Configuration commune, alimentée par le catalogue de stations du serveur.
const ecranActuel = document.body.dataset.ecran === "4" ? "4" : "3";
const apercu = document.documentElement.dataset.apercu === "true";
const formNavigation = $("configuration");
const choixStation = $("choix-station");
const choixDirection = $("choix-direction");
let catalogue = [];
const normaliserChoix = s => String(s || "").normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\([^)]*\)/g, "").replace(/[^a-z0-9]/g, "");

function adresseEcran(ecran, nom = station, sens = direction) {
  const url = new URL(apercu ? location.href : (ecran === "4" ? "/ecran4" : "/"), location.href);
  url.search = "";
  url.hash = "";
  if (apercu) url.searchParams.set("ecran", ecran);
  url.searchParams.set("station", nom);
  url.searchParams.set("direction", sens);
  if (parametres.get("kiosk") === "1") url.searchParams.set("kiosk", "1");
  return url.href;
}

function mettreLiens(nom = station, sens = direction) {
  $("lien-plan").href = adresseEcran("3", nom, sens);
  $("lien-station").href = adresseEcran("4", nom, sens);
}
function optionsSelect(select, options, selection) {
  const elements = options.map(({ valeur, libelle }) => {
    const opt = document.createElement("option");
    opt.value = valeur; opt.textContent = libelle;
    return opt;
  });
  select.replaceChildren(...elements);
  const match = options.find(o => o.valeur === selection ||
    normaliserChoix(o.libelle) === normaliserChoix(selection));
  if (match) select.value = match.valeur;
}
function remplirStations(selection) {
  const route = catalogue.find(r => r.nom === choixDirection.value);
  const liste = route?.stations || [];
  optionsSelect(choixStation, liste.map(s => ({ valeur: s.id, libelle: s.nom })), selection);
  choixStation.disabled = !liste.length;
  $("appliquer").disabled = !liste.length;
}
function stationSelectionnee() {
  const route = catalogue.find(r => r.nom === choixDirection.value);
  return route?.stations.find(s => s.id === choixStation.value)?.nom || station;
}

mettreLiens();
formNavigation.addEventListener("submit", e => {
  e.preventDefault();
  if (choixStation.disabled) return;
  // URL partagée et lisible ; l'identifiant API reste disponible dans le catalogue.
  location.href = adresseEcran(ecranActuel, stationSelectionnee(), choixDirection.value);
});
choixDirection.addEventListener("change", () => {
  const precedent = choixStation.value || station;
  remplirStations(precedent);
});

// Option facultative pour un véritable écran de quai sans panneau de réglages.
if (parametres.get("kiosk") === "1") $("navigation").hidden = true;
else (async () => {
  try {
    const rep = await fetch("/api/stations");
    const data = await rep.json();
    if (!rep.ok || !Array.isArray(data.directions) || !data.directions.length) throw Error(data.erreur || "Liste indisponible");
    catalogue = data.directions;
    optionsSelect(choixDirection, catalogue.map(r => ({ valeur: r.nom, libelle: r.nom })), direction);
    choixDirection.disabled = false;
    remplirStations(station);
  } catch (e) {
    $("etat-navigation").textContent = "Sélecteur indisponible — utilise l’URL.";
  }
})();
