# Path to your d.rymcg.tech checkout (override with: make ROOT_DIR=... <target>)
ROOT_DIR ?= ${HOME}/git/vendor/enigmacurry/d.rymcg.tech
include ${ROOT_DIR}/_scripts/Makefile.projects
include ${ROOT_DIR}/_scripts/Makefile.instance

.PHONY: config-hook
config-hook:
	@${BIN}/reconfigure_ask ${ENV_FILE} BILLBOARD_TRAEFIK_HOST "Enter the Billboard domain name" billboard${INSTANCE_URL_SUFFIX}.${ROOT_DOMAIN}
	@${BIN}/reconfigure ${ENV_FILE} BILLBOARD_INSTANCE=$${instance:-default}
	@${BIN}/reconfigure_ask_validate_regex ${ENV_FILE} BILLBOARD_PAIRING_CODES "Let new screens show a pairing code? Enter on, or off if you prepare every screen with a setup key" on "^(on|off)$$"
	@echo ""
	@node ../../release-key.mjs ${ENV_FILE}
	@node initial-account.mjs configure ${ENV_FILE} ${BIN}
	@echo ""

.PHONY: override-hook
override-hook:
	@${BIN}/docker_compose_override ${ENV_FILE} project=:billboard instance=@BILLBOARD_INSTANCE traefik_host=@BILLBOARD_TRAEFIK_HOST ip_sourcerange=@BILLBOARD_IP_SOURCERANGE traefik_entrypoint=BILLBOARD_TRAEFIK_ENTRYPOINT homepage_labels_enable=BILLBOARD_HOMEPAGE_LABELS_ENABLE homepage_group=BILLBOARD_HOMEPAGE_GROUP homepage_name=BILLBOARD_HOMEPAGE_NAME homepage_icon=BILLBOARD_HOMEPAGE_ICON homepage_description=BILLBOARD_HOMEPAGE_DESCRIPTION homepage_show_stats=BILLBOARD_HOMEPAGE_SHOW_STATS

.PHONY: install-hook-pre
install-hook-pre:
	@echo

.PHONY: install-hook
install-hook:
	@echo
	@node initial-account.mjs install ${ENV_FILE}

.PHONY: shell # Enter container shell
shell:
	@make --no-print-directory docker-compose-shell SERVICE=billboard

.PHONY: accounts # List everyone who can sign in
accounts:
	@make --no-print-directory docker-compose-lifecycle-cmd EXTRA_ARGS="exec billboard node /app/central.js accounts"

.PHONY: check-name
check-name:
	@[[ "$${name}" =~ ^[A-Za-z0-9][A-Za-z0-9._@+-]{1,79}$$ ]] || (echo "Add name=NAME, using 2 to 80 letters, digits or . _ @ + -" && false)

.PHONY: add-account # Add a customer, asking for a password (name=NAME)
add-account: check-name
	@make --no-print-directory docker-compose-lifecycle-cmd EXTRA_ARGS="exec billboard node /app/central.js add $${name}"

.PHONY: add-admin # Add a service administrator, asking for a password (name=NAME)
add-admin: check-name
	@make --no-print-directory docker-compose-lifecycle-cmd EXTRA_ARGS="exec billboard node /app/central.js add-admin $${name}"

.PHONY: remove-admin # Remove a service administrator, but never the last one (name=NAME)
remove-admin: check-name
	@make --no-print-directory docker-compose-lifecycle-cmd EXTRA_ARGS="exec billboard node /app/central.js remove-admin $${name}"

.PHONY: password # Change someone's password and sign them out everywhere (name=NAME)
password: check-name
	@make --no-print-directory docker-compose-lifecycle-cmd EXTRA_ARGS="exec billboard node /app/central.js password $${name}"
