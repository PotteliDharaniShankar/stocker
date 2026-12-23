"""WSGI entry point for local development and AWS Elastic Beanstalk."""
from app import create_app

application = create_app()

if __name__ == "__main__":
    application.run(host="0.0.0.0", port=5000, debug=False)
