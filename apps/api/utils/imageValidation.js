'use strict';

const sharp = require('sharp');

function hasAllowedImageSignature(file) {
  const buffer = file && file.buffer;
  if (!Buffer.isBuffer(buffer)) return false;

  if (file.mimetype === 'image/jpeg') {
    return buffer.length >= 3
      && buffer[0] === 0xff
      && buffer[1] === 0xd8
      && buffer[2] === 0xff;
  }

  if (file.mimetype === 'image/png') {
    return buffer.length >= 8
      && buffer.subarray(0, 8).equals(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      );
  }

  if (file.mimetype === 'image/webp') {
    return buffer.length >= 12
      && buffer.toString('ascii', 0, 4) === 'RIFF'
      && buffer.toString('ascii', 8, 12) === 'WEBP';
  }

  return false;
}

async function stripImageMetadata(buffer) {
  if (!Buffer.isBuffer(buffer)) {
    throw new TypeError('Image buffer is required');
  }

  return sharp(buffer, { failOn: 'error', animated: false })
    .rotate()
    .toBuffer();
}

module.exports = { hasAllowedImageSignature, stripImageMetadata };
