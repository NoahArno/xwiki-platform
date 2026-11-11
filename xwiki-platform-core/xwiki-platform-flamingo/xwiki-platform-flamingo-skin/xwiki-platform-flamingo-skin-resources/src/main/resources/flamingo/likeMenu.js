/*
 * See the NOTICE file distributed with this work for additional
 * information regarding copyright ownership.
 *
 * This is free software; you can redistribute it and/or modify it
 * under the terms of the GNU Lesser General Public License as
 * published by the Free Software Foundation; either version 2.1 of
 * the License, or (at your option) any later version.
 *
 * This software is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU
 * Lesser General Public License for more details.
 *
 * You should have received a copy of the GNU Lesser General Public
 * License along with this software; if not, write to the Free
 * Software Foundation, Inc., 51 Franklin St, Fifth Floor, Boston, MA
 * 02110-1301 USA, or see the FSF site: http://www.fsf.org.
 */
/*
 * Handle the favorite button displayed in the content menu (see menus_content.vm).
 *
 * The Like extension is used to favorite pages, so the button talks to the same endpoint as the like button displayed
 * in the page footer, and both buttons (and the like counter) are kept in sync whichever one is used.
 */
require(['jquery'], function ($) {
  $(function () {
    var button = $('.like-menu-button').first();
    if (!button.length) {
      return;
    }

    var icon = button.find('.like-menu-icon');
    var label = button.find('.like-menu-label');
    var likeCountInput = document.getElementById('is-liked');
    var pending = false;

    var setting = function (name) {
      return button.attr('data-' + name);
    };

    var isLiked = function () {
      return button.attr('data-liked') === 'true';
    };

    // Update the content menu button.
    var updateButton = function (liked) {
      button.attr('data-liked', liked ? 'true' : 'false').attr('aria-pressed', liked ? 'true' : 'false');
      icon.toggleClass('fa-star', liked).toggleClass('fa-star-o', !liked).toggleClass('text-warning', liked);
      label.text(liked ? setting('label-unlike') : setting('label-like'));
      button.attr('title', liked ? setting('hint-unlike') : setting('hint-like'));
    };

    var formatCount = function (template, count) {
      return template.replace('__COUNT__', count);
    };

    // Update the like button and the like counter displayed in the page footer.
    var updateFooter = function (liked, data) {
      var container = $('.like-container').first();
      if (!container.length) {
        return;
      }
      var footerButton = container.find('.like-button').first();
      if (data && data.buttonhtml) {
        footerButton.html(data.buttonhtml);
      }
      footerButton.toggleClass('btn-primary', liked).toggleClass('btn-default', !liked);
      footerButton.attr('title', liked ? setting('footer-hint-unlike') : setting('footer-hint-like'));
      if (likeCountInput) {
        $(likeCountInput).val(liked ? 'true' : 'false');
      }
      if (data && typeof data.counter === 'number') {
        var count = data.counter;
        container.find('.like-number').attr('data-like-count', count);
        var link = container.find('.like-number a').first();
        var template = count === 0 ? setting('footer-count-zero')
          : (count === 1 ? setting('footer-count-one') : setting('footer-count-many'));
        link.text(formatCount(template, count));
        link.attr('title', formatCount(setting('footer-count-title'), count));
      }
    };

    var notify = function (message, level) {
      if (window.XWiki && XWiki.widgets && XWiki.widgets.Notification) {
        new XWiki.widgets.Notification(message, level);
      }
    };

    var toggle = function () {
      if (pending) {
        return;
      }
      var liked = isLiked();
      var action = liked ? 'unlike' : 'like';
      pending = true;
      button.prop('disabled', true);
      var request = $.post(setting('endpoint'), {
        xaction: action,
        form_token: setting('form-token'),
        document: setting('document')
      });
      request.done(function (data) {
        updateButton(!liked);
        updateFooter(!liked, data);
        notify(!liked ? setting('success-like') : setting('success-unlike'), 'done');
      });
      request.fail(function () {
        notify(setting('error'), 'error');
      });
      request.always(function () {
        pending = false;
        button.prop('disabled', false);
      });
    };

    button.on('click', function (event) {
      event.preventDefault();
      toggle();
    });

    // Keep the content menu button in sync when the user uses the like button displayed in the page footer.
    var footerButtonElement = document.querySelector('.like-container .like-button');
    if (footerButtonElement && window.MutationObserver) {
      new MutationObserver(function () {
        var liked = footerButtonElement.classList.contains('btn-primary');
        if (liked !== isLiked()) {
          updateButton(liked);
        }
      }).observe(footerButtonElement, {attributes: true, attributeFilter: ['class', 'title']});
    }
  });
});
