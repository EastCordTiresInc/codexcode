const { dropboxSharedFolderUrl, listDropboxPhotos } = require('./lib/dropbox-photos');

exports.handler = async function getDropboxPhotos(event) {
  if (event.httpMethod !== 'GET') {
    return json(405, { message: 'Method not allowed.' });
  }

  const link = dropboxSharedFolderUrl(event.queryStringParameters?.link);
  if (!link) {
    return json(400, { message: 'A Dropbox shared folder link is required.' });
  }

  try {
    const images = await listDropboxPhotos(link);
    const photos = images.map((image) => {
      const params = new URLSearchParams({ link, name: image.name });
      return {
        name: image.name,
        url: `/.netlify/functions/get-dropbox-photo?${params.toString()}`,
      };
    });
    return json(200, { photos });
  } catch (error) {
    console.error('[EastCord dropbox] Could not read shared folder.', error.message);
    return json(502, { message: 'Dropbox photos could not be loaded.', photos: [] });
  }
};

function json(statusCode, payload) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
    body: JSON.stringify(payload),
  };
}
