const { dropboxSharedFolderUrl, readDropboxPhoto } = require('./lib/dropbox-photos');

exports.handler = async function getDropboxPhoto(event) {
  if (event.httpMethod !== 'GET') {
    return {
      statusCode: 405,
      headers: { 'Content-Type': 'text/plain' },
      body: 'Method not allowed.',
    };
  }

  const link = dropboxSharedFolderUrl(event.queryStringParameters?.link);
  const name = String(event.queryStringParameters?.name || '');
  if (!link || !/^[^\r\n/\\]+\.(jpe?g|png|webp|gif)$/i.test(name)) {
    return {
      statusCode: 400,
      headers: { 'Content-Type': 'text/plain' },
      body: 'A Dropbox photo name is required.',
    };
  }

  try {
    const photo = await readDropboxPhoto(link, name);
    if (!photo) {
      return {
        statusCode: 404,
        headers: { 'Content-Type': 'text/plain' },
        body: 'Photo was not found.',
      };
    }
    return {
      statusCode: 200,
      headers: {
        'Content-Type': photo.contentType,
        'Cache-Control': 'public, max-age=600',
      },
      isBase64Encoded: true,
      body: photo.bytes.toString('base64'),
    };
  } catch (error) {
    console.error('[EastCord dropbox] Could not read photo.', error.message);
    return {
      statusCode: 502,
      headers: { 'Content-Type': 'text/plain' },
      body: 'Dropbox photo could not be loaded.',
    };
  }
};
