const url =
  "https://prim.iledefrance-mobilites.fr/marketplace/v2/navitia/line_reports/lines/line%3AIDFM%3AC01374/line_reports?count=100";

async function testerTrafic() {
  try {
    const response = await fetch(url, {
      headers: {
        apiKey: process.env.PRIM_API_KEY
      }
    });

    console.log("Statut :", response.status);

    const texte = await response.text();

    if (!response.ok) {
      console.log("Erreur PRIM :", texte.slice(0, 500));
      return;
    }

    const data = JSON.parse(texte);

    console.log("Nombre de perturbations :", data.disruptions?.length ?? 0);

    for (const incident of data.disruptions ?? []) {
      console.log("--------------------");
      console.log("Statut :", incident.status);
      console.log("Cause :", incident.cause);
      console.log("Gravité :", incident.severity?.effect);
      console.log("Messages :", incident.messages?.[0]?.text);
    }
  } catch (erreur) {
    console.error("Erreur :", erreur.message);
  }
}

testerTrafic();