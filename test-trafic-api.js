const handler = require("./api/trafic.js");

const req = {
  method: "GET",
  query: {}
};

const res = {
  status(code) {
    this.code = code;
    return this;
  },

  json(body) {
    console.log("Statut HTTP :", this.code);
    console.log("Ligne :", body.ligne);
    console.log("Total perturbations :", body.total);

    console.log("\n--- CIRCULATION ---");
    console.log(JSON.stringify(body.circulation, null, 2));

    console.log("\n--- ACCESSIBILITE ---");
    console.log(JSON.stringify(body.accessibilite, null, 2));

    if (body.error) {
      console.log("Erreur :", body.error);
    }

    return this;
  }
};

handler(req, res);