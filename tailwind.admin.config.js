/** Admin dashboard, Delivery Partner & Restaurant Partner styles (built locally). */
const base = require('./tailwind.config.js');
module.exports = { ...base, content: ['./public/admin/index.html', './public/admin/*.js', './public/partner/index.html', './public/partner/*.js', './public/restaurant-partner/index.html', './public/restaurant-partner/*.js'] };
