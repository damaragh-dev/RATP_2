// Écran 4 : les données proviennent du serveur et non du HTML.
let chargementStation = false;
const DELAI_SORTIES = 10000; // 10 secondes de lecture par page
const DELAI_CORRESPONDANCES = 10000; // 10 secondes de lecture par page
const MODES_STATION = {
  metro: "Métro", rer: "RER", tram: "Tram", train: "Train",
  funiculaire: "Funiculaire", bus: "Bus"
};

function decouper(liste, taille) {
  const pages = [];
  for (let i = 0; i < liste.length; i += taille) pages.push(liste.slice(i, i + taille));
  return pages;
}

// Pagination automatique des panneaux, indépendante des requêtes API.
// Une mise à jour des horaires conserve la page ET le délai restant.
function pagination(id, taille, rendre, delai) {
  let pages = [], index = 0, signature = "", timer = null;
  const cadre = $(id + "-liste");
  const etat = $(id + "-etat");
  function afficher() {
    cadre.replaceChildren(...rendre(pages[index] || []));
    $(id + "-pages").hidden = pages.length <= 1;
    $(id + "-page").textContent = pages.length > 1 ? (index + 1) + " / " + pages.length : "";
  }
  function arreter() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }
  function programmer() {
    arreter();
    if (pages.length > 1) {
      timer = setTimeout(() => {
        timer = null;
        avancer(1);
      }, delai);
    }
  }
  function avancer(pas) {
    if (pages.length <= 1) return;
    index = (index + pas + pages.length) % pages.length;
    afficher();
    // Une navigation manuelle accorde elle aussi un délai complet de lecture.
    programmer();
  }
  $(id + "-precedent").addEventListener("click", () => avancer(-1));
  $(id + "-suivant").addEventListener("click", () => avancer(1));
  return function mettreAJour(liste, disponible, vide, erreur) {
    const prochaineSignature = JSON.stringify([liste, disponible, vide, erreur]);
    if (prochaineSignature === signature) return;
    signature = prochaineSignature;
    const ancienIndex = index;
    pages = disponible ? decouper(liste, taille) : [];
    // Conserver la page active, ou choisir la dernière page encore disponible.
    index = Math.min(index, Math.max(0, pages.length - 1));
    cadre.hidden = !pages.length;
    etat.hidden = pages.length > 0;
    etat.classList.toggle("erreur", !disponible);
    etat.textContent = disponible ? vide : erreur;
    afficher();
    // Ne jamais repousser l'avance automatique à chaque nouvelle réponse.
    if (pages.length <= 1) arreter();
    else if (timer === null || ancienIndex !== index) programmer();
  };
}

// Les pictogrammes sont fixes ; seul leur état provient de la réponse API.
// Un ascenseur disponible ne certifie pas l'accessibilité du chemin entier.
const pictogrammeAscenseur = '<svg viewBox="0 0 36 36" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="12" width="23" height="21" rx="2"/><path d="M15.5 12v21M9 8V3m-3 3 3-3 3 3M22 3v5m-3-3 3 3 3-3"/></svg>';

function creerIconeAccessibilite(s) {
  const ascenseurs = Array.isArray(s.ascenseurs) ? s.ascenseurs : [];
  const enPanne = ascenseurs.some(a=>a.etat==="hors-service");
  const disponibles = ascenseurs.length>0 && ascenseurs.every(a=>a.etat==="disponible");
  // Aucune icône si l'état est inconnu ou si aucun ascenseur n'est lié à la sortie.
  if (!enPanne && !disponibles) return null;
  const conteneur = document.createElement("span");
  conteneur.className = "sortie-accessibilite";
  const etat = enPanne ? "hors-service" : "disponible";
  const symbole = enPanne ? "×" : "✓";
  const libelle = enPanne
    ? "Ascenseur hors service ; accessibilité PMR non garantie"
    : "Ascenseur signalé disponible ; accessibilité PMR non garantie";
  conteneur.classList.add(etat);
  conteneur.setAttribute("role","img");
  const commentaire=s.description&&/ascenseur|escalier|accessib|pmr|fauteuil|rampe/i.test(s.description)
    ? " · Information du référentiel : "+s.description : "";
  conteneur.setAttribute("aria-label",libelle+commentaire);
  conteneur.setAttribute("title",libelle+commentaire);
  // HTML statique : aucune donnée distante n'est insérée dans innerHTML.
  const icone=document.createElement("span");
  icone.className="sortie-picto";
  icone.innerHTML=pictogrammeAscenseur;
  icone.setAttribute("aria-hidden","true");
  const marque=document.createElement("span");
  marque.className="sortie-picto-etat";
  marque.textContent=symbole;
  marque.setAttribute("aria-hidden","true");
  conteneur.append(icone,marque);
  return conteneur;
}

function rendreSorties(sorties) {
  let iconesVisibles = false;
  const elements = sorties.map(s => {
    const li = document.createElement("li");
    li.className = "sortie";
    if (s.numero) {
      const badge = document.createElement("span");
      badge.className = "sortie-numero";
      if (String(s.numero).length > 2) badge.classList.add("longue");
      badge.setAttribute("aria-label", "Sortie " + s.numero);
      const numero = document.createElement("span");
      numero.textContent = s.numero;
      badge.append(numero);
      li.append(badge);
    }
    const nom = document.createElement("span");
    nom.className = "sortie-nom";
    nom.textContent = s.nom || "Nom non renseigné";
    const details=document.createElement("div");
    details.className="sortie-details";
    details.append(nom);
    li.append(details);
    const icone = creerIconeAccessibilite(s);
    if (icone) {
      li.append(icone);
      iconesVisibles = true;
    }
    return li;
  });
  // La légende n'occupe de place que sur une page contenant des états connus.
  $("sorties-legende").hidden = !iconesVisibles;
  return elements;
}

const afficherSorties = pagination("sorties", 6, rendreSorties, DELAI_SORTIES);

// Les lignes restent visibles même lorsque l'API ne fournit aucun horaire.
// Une ligne avec plusieurs destinations conserve chaque sens disponible.
function lignesAvecDeparts(lignes,departs) {
  const resultat=[];
  for(const ligne of lignes){
    const disponibles=departs.filter(d=>d.id===ligne.id && d.mode===ligne.mode && d.numero===ligne.numero);
    if(disponibles.length)resultat.push(...disponibles);
    else resultat.push({...ligne,destination:"Horaire non renseigné",source:"indisponible",dates:[]});
  }
  return resultat;
}
function attenteCorrespondance(el,maintenant=Date.now()) {
  const date=el.datesDepart.find(d=>Number.isFinite(d)&&d-maintenant>=-20000);
  const secondes=(date-maintenant)/1000;
  el.textContent=!Number.isFinite(secondes)?"—":secondes<=0?
    (el.sourceDepart==="temps-reel"?"À quai":"0 min"):Math.ceil(secondes/60)+" min";
  el.classList.toggle("sans-horaire",!Number.isFinite(secondes));
}
function afficherAttentesCorrespondances() {
  const maintenant=Date.now();
  for(const el of $("departs-liste").querySelectorAll(".depart-attente")) attenteCorrespondance(el,maintenant);
}
setInterval(afficherAttentesCorrespondances,1000);
function rendreDeparts(departs) {
  return departs.map(d=>{
    const row=document.createElement("div");
    row.className="depart-correspondance";
    const details=document.createElement("div");
    details.className="depart-details";
    const destination=document.createElement("span");
    destination.className="depart-destination";
    destination.textContent=d.destination||"Horaire non renseigné";
    details.append(destination);
    if(d.source==="theorique"){
      const source=document.createElement("span");
      source.className="depart-source";
      source.textContent="Horaire théorique";
      details.append(source);
    }
    const temps=document.createElement("span");
    temps.className="depart-attente";
    temps.datesDepart=(d.dates||[d.date]).map(Date.parse).filter(Number.isFinite).sort((a,b)=>a-b);
    temps.sourceDepart=d.source||"temps-reel";
    attenteCorrespondance(temps);
    row.append(creerPastille(d),details,temps);
    return row;
  });
}
const afficherDeparts = pagination("departs",5,rendreDeparts,DELAI_CORRESPONDANCES);

async function chargerStation() {
  if (chargementStation) return;
  chargementStation = true;
  try {
    const params = new URLSearchParams({ station, direction });
    const rep = await fetch("/api/station?" + params);
    const data = await rep.json();
    if (!rep.ok || !data.station || !data.ligne ||
        !Array.isArray(data.correspondances) || !Array.isArray(data.sorties)) {
      throw new Error(data.erreur || "Format des données incorrect");
    }
    appliquerLigne(data.ligne);
    $("nom-station").textContent = data.station.nom;
    $("direction").textContent = data.direction;
    afficherSorties(data.sorties, data.sortiesDisponibles === true,
      "Aucune sortie répertoriée", "Sorties momentanément indisponibles");
    const departs=Array.isArray(data.departsCorrespondances)?data.departsCorrespondances:[];
    afficherDeparts(lignesAvecDeparts(data.correspondances,departs),data.correspondancesDisponibles===true,
      "Aucune autre ligne répertoriée","Correspondances momentanément indisponibles");
    afficherTrafic(data.perturbations || []);
  } catch (e) {
    console.error("Station :", e);
    $("nom-station").textContent = station;
    $("direction").textContent = direction;
    afficherSorties([], false, "", "Sorties momentanément indisponibles");
    afficherDeparts([],false,"","Horaires des correspondances momentanément indisponibles");
    afficherTrafic([{ message: e.message || "Information momentanément indisponible" }]);
  } finally { chargementStation = false; }
}

chargerStation();
setInterval(chargerStation, 30000);
