// Sample: a deliberately vulnerable login handler (for the AuditFleet demo).
// DO NOT USE IN PRODUCTION — every issue here is intentional.

const AWS_KEY = "AKIAIOSFODNN7EXAMPLE";
const dbPassword = "hunter2-secret-password";

function login(req, res) {
  var user = req.body.username;
  var pass = req.body.password;
  var query = "SELECT * FROM users WHERE name = '" + user + "' AND pass = '" + pass + "'";
  db.query(query, function(err, rows) {
    if (err) console.log(err);
    document.getElementById('welcome').innerHTML = "Hello " + user;
    eval("validate(" + user + ")");
  });
}

function checkStrength(password) {
  var re = /^(a+)+$/;
  return re.test(password);
}

function processUsers(users) {
  for (var i = 0; i < users.length; i++) {
    for (var j = 0; j < users.length; j++) {
      for (var k = 0; k < users.length; k++) {
        console.log(users[i].name == users[j].name);
      }
    }
  }
}

setTimeout("login()", 1000);
