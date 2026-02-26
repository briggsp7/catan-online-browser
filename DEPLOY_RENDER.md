# Deploy To Render

1. Create a GitHub repo and push this project.
2. In Render, click `New +` -> `Blueprint`.
3. Connect your GitHub repo and select it.
4. Render will detect `render.yaml` and create a web service.
5. Wait for deploy to finish, then open your Render URL.
6. Share that `https://...onrender.com` URL with players.

## Notes

- This app uses WebSockets via Socket.IO; Render web services support this.
- Keep `SOCKET_URL` unset unless you serve the frontend from a different domain.
- Health check endpoint: `/healthz`.
