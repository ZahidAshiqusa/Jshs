const fs = require('fs');
const path = require('path');

const PRIMARY_BANNER_IMAGE = path.resolve(__dirname, '../public/assets/aistudio/IMG-20261214-WA1696_7fb65aad.jpg');
const IMAGE_DIRECTORY = path.resolve(__dirname, '../media');
const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg']);

function getBrandImagePaths() {
  const paths = [];
  if (fs.existsSync(PRIMARY_BANNER_IMAGE)) {
    paths.push(PRIMARY_BANNER_IMAGE);
  }
  try {
    const mediaImgs = fs.readdirSync(IMAGE_DIRECTORY, { withFileTypes: true })
      .filter((entry) => entry.isFile() && IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase()))
      .map((entry) => path.join(IMAGE_DIRECTORY, entry.name))
      .sort();
    paths.push(...mediaImgs);
  } catch (_) {}
  return paths;
}

function getRandomBrandImagePath() {
  if (fs.existsSync(PRIMARY_BANNER_IMAGE)) {
    return PRIMARY_BANNER_IMAGE;
  }
  const imagePaths = getBrandImagePaths();
  if (!imagePaths.length) return null;
  return imagePaths[Math.floor(Math.random() * imagePaths.length)];
}

function readRandomBrandImage() {
  const imagePath = getRandomBrandImagePath();
  if (!imagePath) return null;
  try {
    return fs.readFileSync(imagePath);
  } catch (_) {
    return null;
  }
}

module.exports = {
  PRIMARY_BANNER_IMAGE,
  getBrandImagePaths,
  getRandomBrandImagePath,
  readRandomBrandImage,
};
