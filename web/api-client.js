(function (root, factory) {
	const api = factory();
	if (typeof module === "object" && module.exports) module.exports = api;
	else root.GridlineApi = api;
})(typeof window !== "undefined" ? window : globalThis, function () {
	// createApi wraps fetch for the JSON API. The returned function resolves with
	// the parsed JSON body and rejects with an Error whose message is the
	// server's `error` text, or `fallbackMessage` when the response is not JSON
	// (for example a plain-text refusal from the local-only guard).
	//
	// Options are fetch options plus:
	//   fallbackMessage  message used when the server gives no usable error
	function createApi(fetchImpl) {
		return async function api(url, options = {}) {
			const { fallbackMessage = "Request failed", ...init } = options;
			const response = await fetchImpl(url, init);
			if (!response.ok) {
				const payload = await response.json().catch(() => ({}));
				throw new Error(payload?.error || fallbackMessage);
			}
			return response.json();
		};
	}

	return { createApi };
});
