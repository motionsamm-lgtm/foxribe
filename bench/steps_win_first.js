// Only opens the app once, so that it makes its folders.
module.exports = async ({ until }) => { await until("$('setup').dataset.state !== 'checking'", 90000); };
