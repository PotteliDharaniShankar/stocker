"""Flask application factory for STOCKER."""
import logging
from flask import Flask, jsonify
from flask_wtf.csrf import CSRFProtect
from .config import Config

csrf = CSRFProtect()


def _configure_logging(app: Flask) -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    if app.config.get("ENABLE_CLOUDWATCH_LOGS"):
        try:
            import watchtower
            handler = watchtower.CloudWatchLogHandler(log_group=app.config["CLOUDWATCH_LOG_GROUP"])
            app.logger.addHandler(handler)
        except Exception as exc:  # pragma: no cover
            app.logger.warning("CloudWatch logging unavailable locally: %s", exc)


def create_app(config_object=Config) -> Flask:
    app = Flask(__name__)
    app.config.from_object(config_object)

    csrf.init_app(app)
    _configure_logging(app)

    @app.after_request
    def apply_security_headers(response):
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        if app.config.get("FLASK_ENV") == "production":
            response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
        return response

    @app.route("/api/health")
    def health():
        return jsonify({"status": "ok", "service": "stocker-flask"}), 200

    from .routes.api import api_bp
    app.register_blueprint(api_bp, url_prefix="/api")

    return app
