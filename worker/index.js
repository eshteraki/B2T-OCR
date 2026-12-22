export default {
  async fetch(request, env) {
    return new Response(
      JSON.stringify({
        success: true,
        service: "B2T-OCR Quota Worker",
        message: "Worker is running"
      }),
      {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store"
        }
      }
    );
  }
};
