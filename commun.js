// Éléments partagés par les écrans 3 et 4.
const parametres = new URLSearchParams(window.location.search);
const station = parametres.get("station") || "Belleville";
const direction = parametres.get("direction") || "Nation";
const $ = id => document.getElementById(id);
let messagesTrafic = [];
let pagesTrafic = [];
let indexTrafic = 0;

function appliquerLigne(ligne) {
  $("numero").textContent = ligne.numero;
  document.documentElement.style.setProperty("--ligne", ligne.couleur || "#173b9f");
  document.documentElement.style.setProperty("--texte-ligne", ligne.couleurTexte || "#fff");
}

function actualiserHorloge() {
  $("heure").textContent = new Date().toLocaleTimeString("fr-FR", {
    hour: "2-digit", minute: "2-digit"
  });
}

// Les correspondances et leurs couleurs proviennent du serveur PRIM.
const MODES = { metro: "Métro", rer: "RER", tram: "Tram", train: "Train", funiculaire: "Funiculaire", bus: "Bus" };

function creerPastille(ligne) {
  const { mode, numero, couleur, couleurTexte } = ligne;
  const code = String(numero || "");
  const pastille = document.createElement("span");
  pastille.className = "pastille";
  if (code.length > 2) pastille.classList.add("longue");
  if (code.length > 4) pastille.classList.add("tres-longue");
  pastille.style.setProperty("--couleur-pastille", couleur || "#e6eaf0");
  pastille.style.setProperty("--texte-pastille", couleurTexte || "#07111e");
  const libelle = (MODES[mode] || "Ligne") + " " + code;
  pastille.setAttribute("aria-label", libelle);
  pastille.setAttribute("title", libelle);

  // Même forme ronde pour tous : A, B, 1, 11, T3b, etc.
  const texte = document.createElement("span");
  texte.textContent = code;
  pastille.append(texte);
  return pastille;
}

// Affichage des perturbations
function afficherTrafic(perturbations) {
  const nouveaux = perturbations.filter(p => p.message).map(p => ({message:p.message,type:p.type||"information"}));
  if (JSON.stringify(nouveaux) !== JSON.stringify(messagesTrafic)) {
    messagesTrafic = nouveaux;
    indexTrafic = 0;
    preparerPagesTrafic();
  }
  afficherMessageTrafic();
}

// Répartir les textes trop longs en plusieurs pages à la taille d'écran réelle.
// On garde une police large, sans tronquer le message ni réduire la lisibilité.
function preparerPagesTrafic() {
  const texte = $("trafic-texte");
  const zone = texte.parentElement;
  pagesTrafic = [];

  function tient(contenu) {
    texte.textContent = contenu;
    return texte.scrollHeight <= zone.clientHeight + 1;
  }

  for (const {message,type} of messagesTrafic) {
    const ajouter = texte => pagesTrafic.push({texte,type});
    const mots = message.replace(/\s+/g, " ").trim().split(" ");
    let page = "";

    for (const mot of mots) {
      const essai = page ? page + " " + mot : mot;
      if (tient(essai)) {
        page = essai;
        continue;
      }

      if (page) ajouter(page);
      page = "";

      // Cas rare : une URL ou un mot très long. On évite tout texte coupé.
      if (tient(mot)) {
        page = mot;
      } else {
        for (const caractere of mot) {
          if (page && !tient(page + caractere)) {
            ajouter(page);
            page = "";
          }
          page += caractere;
        }
      }
    }

    if (page) ajouter(page);
  }

  indexTrafic = Math.min(indexTrafic, Math.max(0, pagesTrafic.length - 1));
  afficherMessageTrafic();
}

function afficherMessageTrafic() {
  const total = pagesTrafic.length;
  const page=pagesTrafic[indexTrafic];
  $("trafic-texte").textContent = page ? page.texte : "Aucune perturbation signalée";
  $("trafic").classList.toggle("alerte",!!page);
  $("trafic").classList.toggle("perturbation-ligne",page?.type==="circulation");
  $("trafic").classList.toggle("equipement",page?.type==="equipement");
  $("trafic-statut").textContent=page?.type==="circulation"?"Trafic perturbé":
    page?.type==="equipement"?"Accessibilité":"Info trafic";

  $("trafic-page").textContent = total > 1
    ? `${indexTrafic + 1}/${total}`
    : "";
}

// Les messages de trafic longs sont paginés, sans réduction de la police.
let resizeTrafic;
window.addEventListener("resize", () => {
  clearTimeout(resizeTrafic);
  resizeTrafic = setTimeout(preparerPagesTrafic, 150);
});
setInterval(() => {
  if (pagesTrafic.length > 1) {
    indexTrafic = (indexTrafic + 1) % pagesTrafic.length;
    afficherMessageTrafic();
  }
}, 12000);
actualiserHorloge();
setInterval(actualiserHorloge, 1000);
