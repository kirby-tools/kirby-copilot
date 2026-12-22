FROM debian:trixie-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends apache2 libapache2-mod-fcgid php-cgi php-curl php-mbstring php-xml ca-certificates \
    && a2enmod rewrite fcgid \
    && rm -rf /var/lib/apt/lists/*

COPY fcgid-site.conf /etc/apache2/sites-available/000-default.conf

CMD ["apachectl", "-D", "FOREGROUND"]
