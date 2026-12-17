const handler = require("./api/passages.js");

const req = {
  query: {
    stop: "STIF:StopPoint:Q:463016:"
  }
};

const res = {
  status(code) {
    this.code = code;
    return this;
  },

  json(body) {
    console.log(this.code, JSON.stringify(body, null, 2));
  }
};

handler(req, res);