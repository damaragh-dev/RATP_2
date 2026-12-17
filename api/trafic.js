// api/trafic.js
//  API des perturbations de la ligne 2

const URL_PRIM =
  "https://prim.iledefrance-mobilites.fr/marketplace/v2/navitia/line_reports/lines/line%3AIDFM%3AC01372/line_reports?count=100";

// Nettoyer les messages HTML
function nettoyerTexte(texte = "") {
  return texte
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

// Choisir le message le plus adapté
function choisirMessage(messages = []) {
  const priorites = ["web", "title", "pids", "notification"];

  for (const type of priorites) {
    const message = messages.find(m => m.channel?.types?.includes(type));
    if (message) return nettoyerTexte(message.text);
  }

  return nettoyerTexte(messages[0]?.text || "");
}

// Relier chaque perturbation à ses stations
function trouverStations(rapports = []) {
  const stations = new Map();

  for (const rapport of rapports) {
    for (const objet of rapport.pt_objects || []) {
      const zone = objet.stop_area;
      if (!zone) continue;

      for (const lien of zone.links || []) {
        if (!stations.has(lien.id)) stations.set(lien.id, new Set());
        stations.get(lien.id).add(zone.name);
      }
    }
  }

  return stations;
}

// API Vercel
module.exports = async (req, res) => {
  try {
    const response = await fetch(URL_PRIM, {
      headers: { apiKey: process.env.PRIM_API_KEY }
    });

    if (!response.ok) {
      return res.status(502).json({
        error: "Erreur API PRIM",
        statut: response.status
      });
    }

    const data = await response.json();
    const stations = trouverStations(data.line_reports);

    const incidents = (data.disruptions || [])
      .filter(d => d.status === "active")
      .map(d => {
        const message = choisirMessage(d.messages);

        const accessibilite =
          (d.tags || []).some(tag => /ascenseur|escalator/i.test(tag)) ||
          /panne.*ascenseur|panne.*escalator/i.test(message);

        return {
          id: d.disruption_id || d.id,
          message,
          stations: [
            ...new Set([
              ...(stations.get(d.id) || []),
              ...(stations.get(d.disruption_id) || [])
            ])
          ],
          cause: d.cause || null,
          gravite: d.severity?.effect || null,
          accessibilite
        };
      })
      .filter(d => d.message);

    // Supprimer les doublons en gardant toutes les stations
    const parMessage = new Map();

    for (const incident of incidents) {
      const cle = incident.message.toLowerCase();
      const existant = parMessage.get(cle);

      if (existant) {
        existant.stations = [
          ...new Set([...existant.stations, ...incident.stations])
        ];
      } else {
        parMessage.set(cle, incident);
      }
    }

    const uniques = [...parMessage.values()];

    return res.status(200).json({
      ligne: "2",
      circulation: uniques.filter(d => !d.accessibilite),
      accessibilite: uniques.filter(d => d.accessibilite),
      total: uniques.length
    });
  } catch (erreur) {
    console.error("Erreur trafic :", erreur.message);

    return res.status(500).json({
      error: "Données trafic indisponibles"
    });
  }
};