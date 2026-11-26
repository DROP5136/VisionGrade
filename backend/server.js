
require('dotenv').config();
const { validateStartupConfig } = require('./config/runtime');
try {
  validateStartupConfig();
} catch (err) {
  console.error(`Configuration error: ${err.message}`);
  process.exit(1);
}
const app = require('./app');
const connectDB = require('./config/db');

const PORT = process.env.PORT || 5001;

connectDB().then(() => {
  app.listen(PORT, () => {
    console.log(`Vision-Grade API running on http://localhost:${PORT} [${process.env.NODE_ENV || 'development'}]`);
  });
}).catch((err) => {
  console.error('Failed to connect to MongoDB:', err.message);
  process.exit(1);
});
